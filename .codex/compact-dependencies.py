"""Share data blocks only after npm ci. Runs with isolated macOS Python."""
import ctypes
import hashlib
import os
from pathlib import Path
import stat
import sys
import uuid

lib = ctypes.CDLL(None, use_errno=True)
lib.acl_get_file.restype = ctypes.c_void_p
lib.acl_free.argtypes = [ctypes.c_void_p]


def eligible(path, info):
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
            info.st_uid != os.getuid() or info.st_flags or info.st_mode & 0o7000):
        return False
    # Skip custom ACLs and unknown extended attributes.
    acl = lib.acl_get_file(os.fsencode(path), 0x100)
    if acl:
        lib.acl_free(acl)
        return False
    return ctypes.get_errno() == 2


def attributes(path):
    buf = ctypes.create_string_buffer(256)
    count = lib.listxattr(os.fsencode(path), buf, 256, 1)
    if count == 0:
        return b''
    if count > 0 and buf.raw[:count] == b'com.apple.provenance\0':
        size = lib.getxattr(os.fsencode(path), b'com.apple.provenance', buf, 256, 0, 1)
        if size == 11:
            return buf.raw[:size]
    return None


def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(262144), b''):
            value.update(block)
    return value.digest()


def signature(info):
    return (info.st_dev, info.st_mode, info.st_uid, info.st_gid, info.st_size,
            info.st_flags, info.st_nlink)


def identity(info):
    return signature(info), info.st_ino, info.st_mtime_ns, info.st_ctime_ns


def swap(a, b):
    # Darwin AT_FDCWD and RENAME_SWAP keep the original available for rollback.
    if lib.renameatx_np(-2, os.fsencode(a), -2, os.fsencode(b), 2):
        raise OSError(ctypes.get_errno(), 'Atomic file exchange failed')


def compact(source, target):
    original = target.lstat()
    if original.st_size < 32768 or not eligible(target, original):
        return False
    if source.resolve() != source or target.resolve() != target or source == target:
        return False
    donor = source.lstat()
    if not eligible(source, donor) or signature(original) != signature(donor):
        return False
    attrs = attributes(target)
    if attrs is None or attrs != attributes(source):
        return False
    expected = digest(target)
    if digest(source) != expected:
        return False
    clone = target.with_name('.fcos-clone-' + uuid.uuid4().hex)
    if lib.clonefile(os.fsencode(source), os.fsencode(clone), 1):
        return False
    exchanged = False
    try:
        os.utime(clone, ns=(original.st_atime_ns, original.st_mtime_ns), follow_symlinks=False)
        new = clone.lstat()
        if (signature(new) != signature(original) or not eligible(clone, new) or
                new.st_ino in (donor.st_ino, original.st_ino) or
                new.st_mtime_ns != original.st_mtime_ns or
                attributes(clone) != attrs or digest(clone) != expected or
                identity(target.lstat()) != identity(original) or
                identity(source.lstat()) != identity(donor)):
            return False
        swap(clone, target)
        exchanged = True
    finally:
        # After a swap this path is the original. Never discard it on failure.
        if not exchanged:
            clone.unlink()
    try:
        if (target.lstat().st_ino != new.st_ino or clone.lstat().st_ino != original.st_ino or
                digest(target) != expected or digest(clone) != expected):
            raise RuntimeError('Dependency changed during compaction')
    except BaseException:
        swap(clone, target)
        if clone.lstat().st_ino == new.st_ino:
            clone.unlink()
        raise
    clone.unlink()
    return True


def main():
    target = Path.cwd() / 'node_modules'
    donor = Path(sys.argv[1]) / 'node_modules'
    if donor == target or target.resolve() != target or donor.resolve() != donor:
        return
    for root in (target, donor):
        lock = root / '.package-lock.json'
        if lock.is_symlink() or digest(lock).hex() != sys.argv[2]:
            return
    count = total = 0
    for directory, dirs, names in os.walk(target):
        dirs[:] = [item for item in dirs if not item.startswith('.')]
        for name in names:
            path = Path(directory) / name
            if name.startswith('.') or path.lstat().st_size < 32768:
                continue
            source = donor / path.relative_to(target)
            if source.is_file() and compact(source, path):
                count += 1
                total += path.stat().st_size
    print('Verified independent clones:', count, 'matching bytes:', total)


if __name__ == '__main__':
    main()

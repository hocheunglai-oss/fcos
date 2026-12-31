// Remove the private archive before any imported module snapshots process.env.
const encodedArchive=process.env.FCOS_PRIVATE_BUYER_RECEIVABLE_ARCHIVE;
delete process.env.FCOS_PRIVATE_BUYER_RECEIVABLE_ARCHIVE;
try {
  const {runPrivateBuyerReceivable}=await import('./lib/rapid-release/buyer-receivable-private-release.mjs');
  console.log(JSON.stringify(await runPrivateBuyerReceivable({args:process.argv.slice(2),env:process.env,
    cwd:process.cwd(),encodedArchive})));
} catch (error) {
  const code = [error?.code,error?.message].find(value=>typeof value==='string'
    && /^(?:BUYER_RECEIVABLE|SALESFORCE|HANDOVER|JOURNAL|PINNED|MIRROR)_[A-Z0-9_]+$/u.test(value));
  console.error(code || 'BUYER_RECEIVABLE_PROTECTED_RELEASE_REFUSED');
  process.exitCode=1;
}

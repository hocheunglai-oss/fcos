import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { digest, requireCondition as check } from './contract.mjs';

// Raw preimage is from DEVEE Metadata API retrieve 09SHF000002m9ax2AA.
// Postimage pins are normalized from immutable lifecycle candidate 1cf322bd.
const pins = {
  "before": {
    "classes/FcosBuyerInvoiceValuationV2.cls": "227a6b167fa4a7c8410ed1aee0b340225d7181841e33d528594965364b941b7e",
    "classes/FcosBuyerInvoiceValuationV2.cls-meta.xml": "a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32",
    "classes/FcosBuyerInvoiceValuationV2Test.cls": "4107257453a10ea71c98be9f6605c6074669f84963b66a47520689e9828d4a7b",
    "classes/FcosBuyerInvoiceValuationV2Test.cls-meta.xml": "a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32",
    "classes/FcosTradeDocumentValuationV2.cls": "25a1c1730c80026d3d07dc75c70a33e10ca9106ad0562f9c1ba97315ea79ed3a",
    "classes/FcosTradeDocumentValuationV2.cls-meta.xml": "a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32",
    "classes/InvoiceController.cls": "941564b83727712d9d5056d17d700d77355661f95c5f8396b97838ccf829e9d7",
    "classes/InvoiceController.cls-meta.xml": "93c98277e0edc72d11074aef3a175769c93fa2ea22e2753be76ac5746c951512",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.html": "5b3ae4bd6bc44b3531b3d485935ed349dd504a8e5ae0ab5420b9ba407b59e0a5",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.js": "6b719e82dc38bbb71460a2810f8fe9ed0d110498162ca9b53f2423d0f4da6a00",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.js-meta.xml": "5b0642735826002bc0c0309154622d3b16108678798c8d432ff61570bc04ee75",
    "lwc/fcbInvoiceForm/invoicePaymentTerms.js": "a7b7c4efd7da3c27f35a4f1dcc0a5fb51ef74d4fc4bd43594e8d00205895d8b2",
    "lwc/fcbInvoiceForm/invoiceVesselText.js": "5dbb24562915013a793b45a64fbc979c9db45f587b0357a1ea70c22e13fd05e2",
    "lwc/fcbStemProcessing/fcbStemProcessing.css": "b2ac115e1cf3facddf6e74671c8ad8f85f351c73dcfcb83de5ecd709a108ffe7",
    "lwc/fcbStemProcessing/fcbStemProcessing.html": "dda940545368c4a2aef5245b5c806bf8d588810cdae7bd201918c159f170f1f1",
    "lwc/fcbStemProcessing/fcbStemProcessing.js": "c6d089f43f31503995e5368e29f05770a58d1f5892e9838f936547e228707fcd",
    "lwc/fcbStemProcessing/fcbStemProcessing.js-meta.xml": "70e6f162268d57442bf6ae24982f53bd9181d842c8841aab4295013c2c3bfd67",
    "lwc/fcbStemProcessing/invoiceDueDate.js": "a3a4ac0c772274143a621f4f1a4bed71a5d0f24d4402a1503573524ce320b5fa",
    "triggers/InvoiceTrigger.trigger": "9be6742adf5ca976be0ec510e45cececa23e9fd656fb9c0106f0e30b8ef6e3c3",
    "triggers/InvoiceTrigger.trigger-meta.xml": "b452c1fd048a91563f5255e612d53182f1a0a2302313a309b8e05b03203ca833"
  },
  "after": {
    "classes/FcosBuyerInvoiceValuationV2.cls": "d445178a803004ca62d77632284c5cb670d372fd8de422e34fe3834864e98857",
    "classes/FcosBuyerInvoiceValuationV2.cls-meta.xml": "c64855aab9c9d26a78d7a2ed776198bb4b33e06b0a8c1b6aea6b70e4cb3890f3",
    "classes/FcosBuyerInvoiceValuationV2Test.cls": "c911b61eb3ff06ed508893f0f2dd2bae7e4bc18873443d45b9ff74f295786fad",
    "classes/FcosBuyerInvoiceValuationV2Test.cls-meta.xml": "c64855aab9c9d26a78d7a2ed776198bb4b33e06b0a8c1b6aea6b70e4cb3890f3",
    "classes/FcosTradeDocumentValuationV2.cls": "0215602c41c2196ce1709bda97f0b02970a7f40ebcee13068f0de57a2f178025",
    "classes/FcosTradeDocumentValuationV2.cls-meta.xml": "c64855aab9c9d26a78d7a2ed776198bb4b33e06b0a8c1b6aea6b70e4cb3890f3",
    "classes/InvoiceController.cls": "a6f177491290626a0e034b9041634e644dbf92bee3f49c8e39c296e13a3bf41f",
    "classes/InvoiceController.cls-meta.xml": "8f795a5f8a7137fe044f49f92494ca79e9687279d09540f44dd7954d30cb3875",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.html": "8aa4b9a8dda689b6054dd3bad5d67ef5d7768c7dcec2b351927f106d67ad80d7",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.js": "909fdc74b2625e03d961fbfbe83202cb47ac88cc318682893a9f6b87b6fb021c",
    "lwc/fcbInvoiceForm/fcbInvoiceForm.js-meta.xml": "ff79cf13983a32f92b0eb21570a43a63d337ba36f97a867953a0b8b05057da7d",
    "lwc/fcbInvoiceForm/invoicePaymentTerms.js": "a7b7c4efd7da3c27f35a4f1dcc0a5fb51ef74d4fc4bd43594e8d00205895d8b2",
    "lwc/fcbInvoiceForm/invoiceVesselText.js": "5dbb24562915013a793b45a64fbc979c9db45f587b0357a1ea70c22e13fd05e2",
    "lwc/fcbStemProcessing/fcbStemProcessing.css": "b2ac115e1cf3facddf6e74671c8ad8f85f351c73dcfcb83de5ecd709a108ffe7",
    "lwc/fcbStemProcessing/fcbStemProcessing.html": "711c139bf5a5e416dcee96df69c2ad8a4e735bd66a355949fba3b63794531675",
    "lwc/fcbStemProcessing/fcbStemProcessing.js": "db8750360a857b04b1a9977547d759896878b92f3e417324367962b3593c1378",
    "lwc/fcbStemProcessing/fcbStemProcessing.js-meta.xml": "70e6f162268d57442bf6ae24982f53bd9181d842c8841aab4295013c2c3bfd67",
    "lwc/fcbStemProcessing/invoiceDueDate.js": "a3a4ac0c772274143a621f4f1a4bed71a5d0f24d4402a1503573524ce320b5fa",
    "triggers/InvoiceTrigger.trigger": "52652b5fa93651589b06600b5dc0779875fa426cb8784dff5c3b2ad919f7fde5",
    "triggers/InvoiceTrigger.trigger-meta.xml": "c01a9444a6684aab8dc186a925c21cc72e82db126caf2cca8d56608d5b8af6ca"
  },
  "manifest": "76760eec8a49901fb6161d82e83ee2cccec369562bca9f405fee4c5dc46d0fc2"
};
export const lifecycleNativeBeforeDigest = digest(pins.before);
export const lifecycleNativeAfterDigest = digest(pins.after);

function filesBelow(root, dir = root) {
  return readdirSync(dir, {withFileTypes:true}).flatMap(entry => {
    check(entry.isFile() || entry.isDirectory(), 'PROFORMA_LIFECYCLE_NATIVE_INVALID_PATH');
    const path = join(dir,entry.name);
    return entry.isDirectory() ? filesBelow(root,path) : [relative(root,path).split('\\').join('/')];
  });
}
function normalized(bytes, path) {
  const text = bytes.toString('utf8');
  check(Buffer.from(text,'utf8').equals(bytes), 'PROFORMA_LIFECYCLE_NATIVE_ENCODING_CHANGED');
  let value = text.replace(/\r\n/g,'\n').replace(/\n$/,'');
  // Only metadata XML indentation is normalized; all element text remains significant.
  if (path.endsWith('-meta.xml')) value = value.replace(/>\n[ \t]+(?=<)/g,'>\n');
  return Buffer.from(value,'utf8');
}

// directory is the extracted resource root containing package.xml, classes, lwc and triggers.
// The caller must separately verify the retrieve job, target org, and readback freshness.
export function assertProformaLifecycleNativeInventory({directory, phase, messages}) {
  check(phase === 'before' || phase === 'after', 'PROFORMA_LIFECYCLE_NATIVE_PHASE_CHANGED');
  check(Array.isArray(messages) && messages.length === 0, 'PROFORMA_LIFECYCLE_NATIVE_MESSAGES_CHANGED');
  const actual = filesBelow(directory).sort();
  const expected = [...Object.keys(pins.before), 'package.xml'].sort();
  check(digest(actual) === digest(expected), 'PROFORMA_LIFECYCLE_NATIVE_SCOPE_CHANGED');
  check(digest(readFileSync(join(directory,'package.xml'))) === pins.manifest, 'PROFORMA_LIFECYCLE_NATIVE_MANIFEST_CHANGED');
  const hashes = Object.fromEntries(Object.keys(pins.before).map(path => {
    const bytes = readFileSync(join(directory,path));
    return [path,digest(phase === 'before' ? bytes : normalized(bytes,path))];
  }));
  check(digest(hashes) === (phase === 'before' ? lifecycleNativeBeforeDigest : lifecycleNativeAfterDigest), 'PROFORMA_LIFECYCLE_NATIVE_CONTENT_CHANGED');
  return {inventoryDigest:phase === 'before' ? lifecycleNativeBeforeDigest : lifecycleNativeAfterDigest, files:actual.length - 1};
}

// Generate the direct download from the same sheet definitions as the offline app.
const {writeFile} = require('node:fs/promises');
const {resolve} = require('node:path');
require('./diary-workbook.js');
require('./diary-sheet-layout.js');

async function buildTemplate() {
  const workbook = globalThis.DiaryWorkbook.toBlob(globalThis.DiarySheets.templateSheets());
  const target = resolve(__dirname, '../dist/harugyeol-template.xlsx');
  await writeFile(target, new Uint8Array(await workbook.arrayBuffer()));
}

buildTemplate().catch(error => { console.error(error); process.exitCode = 1; });

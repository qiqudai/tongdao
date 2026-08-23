import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const readDocument = (relativePath) => readFileSync(new URL(relativePath, `file://${repositoryRoot}/`), 'utf8');

const inventory = readDocument('docs/merchant-pages-control-inventory.md');
const specification = readDocument('docs/merchant-order-statistics-parity-spec.md');
const matrix = readDocument('docs/merchant-pages-parity-matrix.md');

const coveredSections = [
  '2.1', '2.2', '2.3', '2.4', '2.5',
  '3.1', '3.2', '3.3',
  '4',
  '5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7',
  '6.1', '6.2', '6.3', '6.4',
  '7.1', '7.2', '7.3',
  '8.1', '8.2', '8.3',
  '9.1', '9.2', '9.3',
  '10.1', '10.2', '10.3',
  '11.1', '11.2', '11.3',
  '12.1', '12.2', '12.3',
  '13.1', '13.2', '13.3',
  '14.1', '14.2', '14.3',
  '15', '16', '17',
];

const requiredSpecificationTokens = [
  '### 6.8 列表页通用工具栏（TBL）',
  'TBL-01',
  'TBL-02',
  'TBL-03',
  'TBL-04',
  'DOC-01',
];
const requiredMatrixTokens = [
  'DEC-07',
  'DEC-08',
  'REF-UNKNOWN-01',
  'DOC-01',
];

const inventoryHeadingToken = (section) => (
  section.includes('.') ? `${section} ` : `${section}. `
);
const missingInventoryHeadings = coveredSections.filter(
  (section) => !inventory.includes(`### ${inventoryHeadingToken(section)}`)
    && !inventory.includes(`## ${inventoryHeadingToken(section)}`),
);
const missingMatrixRows = coveredSections.filter((section) => !matrix.includes(`| ${section} |`));
const missingSpecificationTokens = requiredSpecificationTokens.filter((token) => !specification.includes(token));
const missingMatrixTokens = requiredMatrixTokens.filter((token) => !matrix.includes(token));

if (missingInventoryHeadings.length || missingMatrixRows.length || missingSpecificationTokens.length || missingMatrixTokens.length) {
  globalThis.console.error(JSON.stringify({
    missingInventoryHeadings,
    missingMatrixRows,
    missingSpecificationTokens,
    missingMatrixTokens,
  }, null, 2));
  globalThis.process.exit(1);
}

globalThis.console.log(JSON.stringify({
  status: 'ok',
  inventoryControlGroups: coveredSections.length,
  checked: 'reference headings, coverage-ledger rows, toolbar requirements, decision and unknown boundaries',
}, null, 2));

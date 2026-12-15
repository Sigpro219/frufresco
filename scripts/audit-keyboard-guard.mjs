import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ORDERS_CREATE = path.join(ROOT, 'src/app/admin/orders/create/page.tsx');
const EMAIL_DRAFTS = path.join(ROOT, 'src/components/EmailDraftsModule.tsx');

const errors = [];

function check(condition, message) {
  if (!condition) {
    errors.push(message);
  }
}

const ordersSrc = fs.readFileSync(ORDERS_CREATE, 'utf8');
const draftsSrc = fs.readFileSync(EMAIL_DRAFTS, 'utf8');

// 1. Cero Enter global destructivo en window.addEventListener('keydown')
const ordersKeydownMatch = ordersSrc.match(/const handleKeyDown = \(e: KeyboardEvent\) => \{([\s\S]*?)window\.addEventListener\('keydown', handleKeyDown\);/);
check(Boolean(ordersKeydownMatch), 'orders/create: No se encontró window.addEventListener("keydown", handleKeyDown).');
if (ordersKeydownMatch) {
  const block = ordersKeydownMatch[1];
  check(
    !/handleMergeStagedDuplicateMatch\s*\(|handleMergeDuplicateItem\s*\(|deleteConfirm\.onConfirm\s*\(/.test(block),
    'orders/create: El listener global window keydown NO puede ejecutar handleMergeStagedDuplicateMatch, handleMergeDuplicateItem ni deleteConfirm.onConfirm.'
  );
  check(
    /tagName === 'INPUT'.*tagName === 'TEXTAREA'.*tagName === 'SELECT'/s.test(block),
    'orders/create: El listener global window keydown debe proteger INPUT/TEXTAREA/SELECT antes de atajos.'
  );
}

const draftsKeydownMatch = draftsSrc.match(/const handleKeyDown = \(e: KeyboardEvent\) => \{([\s\S]*?)window\.addEventListener\('keydown', handleKeyDown\);/);
check(Boolean(draftsKeydownMatch), 'EmailDraftsModule: No se encontró window.addEventListener("keydown", handleKeyDown).');
if (draftsKeydownMatch) {
  const block = draftsKeydownMatch[1];
  check(
    !/actionConfirm\.onConfirm\s*\(|deleteConfirm\.onConfirmNotify\s*\(|!!\s*actionConfirm\s*\|\|\s*!!\s*deleteConfirm/.test(block),
    'EmailDraftsModule: El listener global window keydown NO puede incluir actionConfirm ni deleteConfirm en Enter/isBypassKey.'
  );
  check(
    /if\s*\(\s*duplicateMatchConfirm\s*\)\s*\{\s*setDuplicateMatchConfirm\(null\);/.test(block),
    'EmailDraftsModule: El bloque Escape del listener global debe cerrar duplicateMatchConfirm.'
  );
}

// 2. Presencia de stopPropagation() en sku-input-*, staged-qty-input-* y draft-qty-input-*
check(
  /id=\{`sku-input-\$\{visIdx\}`\}[\s\S]{0,2500}e\.stopPropagation\(\)/.test(ordersSrc),
  'orders/create: sku-input-${visIdx} debe llamar e.stopPropagation() en onKeyDown.'
);
check(
  /id=\{`staged-qty-input-\$\{visIdx\}`\}[\s\S]{0,1200}e\.stopPropagation\(\)/.test(ordersSrc),
  'orders/create: staged-qty-input-${visIdx} debe llamar e.stopPropagation() en onKeyDown.'
);
check(
  /id=\{`sku-input-\$\{visIdx\}`\}[\s\S]{0,2500}e\.stopPropagation\(\)/.test(draftsSrc),
  'EmailDraftsModule: sku-input-${visIdx} debe llamar e.stopPropagation() en onKeyDown.'
);
check(
  /id=\{`draft-qty-input-\$\{visIdx\}`\}[\s\S]{0,6000}e\.stopPropagation\(\)/.test(draftsSrc),
  'EmailDraftsModule: draft-qty-input-${visIdx} debe llamar e.stopPropagation() en onKeyDown.'
);

// 3. skipNextStagedBlurRef tipado como string | null (no booleano)
check(
  /const skipNextStagedBlurRef\s*=\s*useRef<string \| null>\(null\)/.test(ordersSrc),
  'orders/create: skipNextStagedBlurRef debe ser useRef<string | null>(null).'
);
check(
  !/const skipNextStagedBlurRef\s*=\s*useRef\(false\)/.test(ordersSrc),
  'orders/create: skipNextStagedBlurRef no puede volver a ser useRef(false).'
);

// 4. Separación visIdx vs origIdx bajo sortStagedAlpha con data-orig-idx y data-staged-id
check(
  /const visibleRows = sortStagedAlpha[\s\S]{0,1200}visibleRows\.map\(\(\{\s*item,\s*origIdx\s*\},\s*visIdx\)/.test(ordersSrc) &&
  /data-orig-idx=\{origIdx\}/.test(ordersSrc) &&
  /data-staged-id=\{item\.id\}/.test(ordersSrc),
  'orders/create: sortStagedAlpha debe separar visIdx de origIdx y exponer data-orig-idx y data-staged-id.'
);

// 5. Botón Trash2 de filas del carrito con tabIndex={-1}
check(
  /tabIndex=\{-1\}[\s\S]{0,80}removeFromCart\(idx\)[\s\S]{0,800}<Trash2/.test(ordersSrc),
  'orders/create: El botón Trash2 de removeFromCart(idx) debe tener tabIndex={-1}.'
);

if (errors.length > 0) {
  console.error('❌ FALLO EN AUDITORÍA DE ERGONOMÍA Y SEGURIDAD DE TECLADO:');
  errors.forEach((err, i) => console.error(`  ${i + 1}. ${err}`));
  process.exit(1);
}

console.log('✅ audit-keyboard-guard: 0 violaciones (orders/create/page.tsx & EmailDraftsModule.tsx protegidos).');
process.exit(0);

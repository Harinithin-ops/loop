const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const loaded = { exports: {} };
const source = fs.readFileSync(path.join(__dirname, '../src/app/utils/authNavigation.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
new Function('exports', outputText)(loaded.exports);
const { safeReturnPath, isAccountPage } = loaded.exports;

test('login returns only to local app routes and avoids account redirect loops', () => {
  assert.equal(safeReturnPath('/messages/?chat=123#latest'), '/messages/?chat=123#latest');
  for (const target of [null, 'https://example.com', '//example.com', '/\\example.com', '/\n/example.com', '/login/', '/signup?next=/messages', '/test/../login', 'javascript:alert(1)']) {
    assert.equal(safeReturnPath(target), '/', String(target));
  }
  assert.equal(isAccountPage('/reset-password/'), true);
  assert.equal(isAccountPage('/messages'), false);
});

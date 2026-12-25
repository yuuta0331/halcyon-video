import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from '../src/escape-html.ts';

test('server text cannot open a tag or leave an attribute', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`),
    '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(1994), '1994');
});

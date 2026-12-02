(() => {
  'use strict';
  const allowed = new Set(['DIV','P','BR','STRONG','B','EM','I','OL','UL','LI','H1','H2','H3','U','S','STRIKE','BLOCKQUOTE','PRE','CODE','A']);
  const discard = new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','IMG','VIDEO','AUDIO']);
  function link(value) { try { const url=new URL(value); return ['https:','http:','mailto:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } }
  function sanitize(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');
    function clean(node) {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.data);
      if (node.nodeType !== Node.ELEMENT_NODE || discard.has(node.tagName)) return document.createDocumentFragment();
      const boldSpan = node.tagName === 'SPAN' && /^(bold|[7-9]00)$/.test(node.style.fontWeight);
      const result = allowed.has(node.tagName) ? document.createElement(node.tagName.toLowerCase()) : boldSpan ? document.createElement('strong') : document.createDocumentFragment();
      if (node.tagName === 'OL' && /^\d{1,6}$/.test(node.getAttribute('start') || '')) result.setAttribute('start', node.getAttribute('start'));
      if (node.tagName === 'LI' && /^-?\d{1,6}$/.test(node.getAttribute('value') || '')) result.setAttribute('value', node.getAttribute('value'));
      if (node.tagName==='A' && link(node.getAttribute('href'))) result.setAttribute('href',link(node.getAttribute('href')));
      if (node.tagName==='LI' && ['todo','done'].includes(node.dataset.task)) result.dataset.task=node.dataset.task;
      for (const child of node.childNodes) result.append(clean(child));
      return result;
    }
    const result = document.createElement('div');
    for (const node of template.content.childNodes) result.append(clean(node));
    return result.innerHTML;
  }
  function fromText(text) {
    const el = document.createElement('div');
    el.textContent = String(text || '');
    return el.innerHTML.replace(/\r\n?/g,'\n').replace(/\n/g,'<br>');
  }
  function textOfSanitized(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    function read(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.data;
      if (node.nodeName === 'BR') return '\n';
      const content = [...node.childNodes].map(read).join('');
      return ['DIV','P','LI','H1','H2','H3','PRE','BLOCKQUOTE'].includes(node.nodeName) ? content + '\n' : content;
    }
    const text = [...template.content.childNodes].map(read).join('');
    return ['DIV','P','LI','H1','H2','H3','PRE','BLOCKQUOTE','OL','UL'].includes(template.content.lastChild?.nodeName) ? text.replace(/\n$/, '') : text;
  }
  function block(html, id) {
    html = sanitize(html);
    return { id, type:'text', text:textOfSanitized(html), html };
  }
  window.RichText = { sanitize, fromText, toText:html=>textOfSanitized(sanitize(html)), block, link };
})();

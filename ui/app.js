(() => {
  'use strict';
  const api = window.notesAPI;
  const rich = window.RichText;
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const imageURL = id => `shinian-media://image/${encodeURIComponent(id)}`;
  const newId = () => crypto.randomUUID();
  let creatingNote = false;
  let note = null, rows = [], totalRows = 0, stats = null, view = 'all', tag = '', dirty = false;
  let windowState = { compact:false, alwaysOnTop:false }, compactEditing = false;
  let currentTheme = 'paper';
  let permanentDeleteId = null;
  let knownTags = [], tagPickerSerial = 0, activeTagIndex = -1;
  let linkSelection = null;
  let richSelection = null, composingEditor = null;
  let saveTimer, savePromise = null, uploadPromise = null, queryTimer, refreshSerial = 0;
  let statsSerial = 0;
  let lastFocus = null, toastTimer, openSerial = 0;
  const narrow = window.ShWindowLayout.narrow;
  const pageSize = 60;
  const viewNames={all:'所有笔记',favorites:'我的收藏',trash:'最近删除',photos:'含图片'};
  let activePanel=null, panelTrigger=null;
  function closePanel(restoreFocus=false) {
    if(!activePanel)return;
    activePanel.hidePopover();
    panelTrigger.setAttribute('aria-expanded','false');
    if(restoreFocus)panelTrigger.focus({preventScroll:true});
    activePanel=null;panelTrigger=null;
  }
  function openPanel(trigger) {
    const panel=$('#'+trigger.dataset.panelTrigger);
    if(activePanel===panel){closePanel(true);return;}
    closePanel();
    if(panel.id==='formatPanel'){
      for(const button of panel.querySelectorAll('[data-format]')){
        const source=[...document.querySelectorAll('.format-toolbar [data-format]')].find(item=>item.dataset.format===button.dataset.format);
        button.hidden=Boolean(source?.getClientRects().length);
        button.disabled=Boolean(source?.disabled);
      }
    }
    if(panel.id==='moreMenu')for(const button of panel.querySelectorAll('[data-proxy]'))button.disabled=$('#'+button.dataset.proxy).disabled;
    const anchor=trigger.getBoundingClientRect();
    panel.showPopover();
    const height=panel.offsetHeight;
    panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,anchor.right-panel.offsetWidth))+'px';
    panel.style.top=Math.max(8,Math.min(innerHeight-height-8,anchor.bottom+4))+'px';
    activePanel=panel; panelTrigger=trigger;
    trigger.setAttribute('aria-expanded','true');
    panel.querySelector('button:not([hidden]):not(:disabled), select')?.focus({preventScroll:true});
  }
  document.querySelectorAll('[data-panel-trigger]').forEach(button=>{
    button.addEventListener('pointerdown',event=>{if(button.id==='formatMore')event.preventDefault();});
    button.addEventListener('click',()=>openPanel(button));
  });
  document.addEventListener('pointerdown',event=>{
    if(activePanel&&!activePanel.contains(event.target)&&!event.target.closest('[data-panel-trigger]'))closePanel();
    document.body.classList.remove('keyboard-input');
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Tab')document.body.classList.add('keyboard-input');
  },true);
  window.addEventListener('resize',()=>closePanel());
  const caption=navigator.windowControlsOverlay;
  const paintCaption=()=>document.body.classList.toggle('native-overlay',Boolean(caption?.visible));
  caption?.addEventListener('geometrychange',paintCaption);
  paintCaption();
  api.onFullScreenChange?.(full=>document.body.classList.toggle('window-fullscreen',full));

  function toast(message, error = false) {
    clearTimeout(toastTimer);
    (document.querySelector('dialog[open]') || document.body).append($('#toast'));
    $('#toast').textContent = message;
    $('#toast').classList.toggle('error', error);
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, error ? 6500 : 3500);
  }
  const safe = fn => async (...args) => { try { return await fn(...args); } catch (error) { toast(error.message || '操作失败，请重试。', true); } };
  function renderWindowState() {
    document.body.classList.toggle('compact-mode', windowState.compact);
    document.body.classList.toggle('compact-editing', compactEditing);
    $('#settingsPin').setAttribute('aria-pressed',String(windowState.alwaysOnTop));
    $('#settingsCompact').setAttribute('aria-pressed',String(windowState.compact));
    $('#alwaysOnTop').classList.toggle('active', windowState.alwaysOnTop);
    $('#alwaysOnTop').setAttribute('aria-pressed', String(windowState.alwaysOnTop));
    $('#alwaysOnTop').title = windowState.alwaysOnTop ? '取消始终置顶' : '始终置顶';
    $('#alwaysOnTop').setAttribute('aria-label', $('#alwaysOnTop').title);
    $('#alwaysOnTop .tool-label').textContent = windowState.alwaysOnTop ? '已置顶' : '置顶';
    $('#compactToggle').classList.toggle('active', windowState.compact);
    $('#compactToggle').setAttribute('aria-pressed', String(windowState.compact));
    $('#compactToggle').title = windowState.compact ? '还原窗口大小' : '切换小窗';
    $('#compactToggle').setAttribute('aria-label', $('#compactToggle').title);
    $('#compactToggle use').setAttribute('href', windowState.compact ? '#i-expand' : '#i-compact');
    $('#compactToggle .tool-label').textContent = windowState.compact ? '还原' : '小窗';
  }
  function showCompactEditor(show) {
    compactEditing = Boolean(show);
    document.body.classList.toggle('compact-editing', compactEditing);
  }
  function status(text, kind = '') {
    $('#saveStatus').className = `save-status ${kind}`;
    $('#saveStatus').innerHTML = `<span></span>${escape(text)}${kind==='error'?' <button type="button" id="retrySave">重试</button>':''}`;
  }
  $('#saveStatus').addEventListener('click',safe(async event=>{
    if(event.target.id==='retrySave') await settle();
  }));
  $('#blocks').addEventListener('error',event=>{
    if (!(event.target instanceof HTMLImageElement)) return;
    const button = event.target.closest('.image-open');
    if (!button) return;
    button.disabled = true;
    button.classList.add('image-unavailable');
    button.textContent = '图片无法读取';
  },true);
  function cacheDraft() {
    const snapshot = note;
    api.writeDraft(snapshot).catch(() => {
      if (note !== snapshot || !dirty) return;
      try { localStorage.setItem(`draft:${note.id}`, JSON.stringify(note)); }
      catch { status('草稿暂未写入，请立即保存', 'error'); }
    });
  }
  function discardDraft(id) { try { localStorage.removeItem(`draft:${id}`); } catch {} }
  function markDirty() {
    if (!note || note.deleted) return;
    dirty = true;
    cacheDraft();
    status('待保存', 'saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => safe(flush)(), 650);
    updateWordCount();
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (composingEditor) return;
    if (savePromise) { await savePromise; if (dirty) return flush(); return; }
    if (!dirty || !note) return;
    savePromise = (async () => {
      try {
        while (dirty && note) {
          const id = note.id;
          const snapshot = structuredClone(note);
          dirty = false;
          status('保存中…', 'saving');
          const saved = await api.save(snapshot);
          if (note?.id === id) {
            note.revision = saved.revision;
            note.updated = saved.updated;
            if (dirty) cacheDraft();
            else { discardDraft(id); status('已保存'); }
          }
        }
      } catch (error) { dirty = true; cacheDraft(); status('保存失败', 'error'); throw error; }
      finally { savePromise = null; }
      await safe(refreshLibrary)();
    })();
    return savePromise;
  }
  async function settle() {
    // Switching notes / closing must capture visible IME text even when no
    // compositionend event has arrived yet. Ordinary autosave waits for it.
    if (composingEditor) {
      const editor = composingEditor;
      editor.blur();
      composingEditor = null;
      editor.dispatchEvent(new Event('input', { bubbles:true }));
    }
    if(note && !note.deleted){
      const title=$('#title').value.replace(/[\r\n]+/g,' ');
      if($('#title').value!==note.title && title!==note.title){note.title=title;markDirty();}
    }
    if (uploadPromise) await uploadPromise;
    await flush();
  }
  function shortDate(timestamp) {
    const date = new Date(timestamp), today = new Date();
    if (date.toDateString() === today.toDateString()) return `今天 ${date.toLocaleTimeString('zh-CN', { hour:'2-digit', minute:'2-digit', hour12:false })}`;
    return date.toLocaleDateString('zh-CN', { month:'2-digit', day:'2-digit', ...(date.getFullYear() !== today.getFullYear() ? { year:'numeric' } : {}) });
  }
  function libraryQuery(offset=0) {
    return { query:$('#search').value, view, tag, sort:$('#sort').value, limit:pageSize, offset };
  }
  async function refreshLibrary({ reset=false, searchOnly=false }={}) {
    const serial = ++refreshSerial;
    const [first, counts] = await Promise.all([api.listPage(libraryQuery()), searchOnly && stats ? null : api.stats()]);
    if(counts && serial >= statsSerial) {
      statsSerial = serial;
      stats = counts;
      renderNavigation();
    }
    if (serial !== refreshSerial) return;
    const previousLength = reset ? 0 : rows.length;
    const length = Math.min(first.total, Math.max(previousLength, pageSize));
    const pages = [];
    for (let offset=pageSize; offset<length; offset+=pageSize) pages.push(api.listPage(libraryQuery(offset)));
    const rest = await Promise.all(pages);
    if (serial !== refreshSerial) return;
    rows = [...first.rows,...rest.flatMap(page => page.rows)];
    totalRows = first.total;
    if (reset) $('#notesList').scrollTop = 0;
    renderLibrary();
  }
  async function loadMore(button) {
    const serial=refreshSerial;
    const offset=rows.length;
    button.disabled=true;
    try {
      const page=await api.listPage(libraryQuery(offset));
      if(serial!==refreshSerial)return;
      const loaded=new Set(rows.map(row=>row.id));
      rows.push(...page.rows.filter(row=>!loaded.has(row.id)));
      totalRows=page.total;
      renderLibrary();
      document.querySelectorAll('.note-card')[offset]?.focus({preventScroll:true});
    } finally { button.disabled=false; }
  }
  function renderNavigation() {
    $('#allCount').textContent = stats.total;
    $('#favCount').textContent = stats.favorites;
    $('#trashCount').textContent = stats.trash;
    $('#tagCount').textContent = stats.tags.length || '';
    $('#tagHint').hidden = Boolean(stats.tags.length);
    $('#viewFilter').value = view;
    $('#tagFilter').innerHTML = '<option value="">全部标签</option>' + stats.tags.map(item => '<option value="'+escape(item.tag)+'">'+escape(item.tag)+'</option>').join('');
    $('#tagFilter').value = tag;
    $('#clearSearch').hidden = !$('#search').value;
    $('#tagList').innerHTML = stats.tags.map((item,index) => `<button class="tag-nav tag-color-${index%6} ${tag === item.tag ? 'active' : ''}" data-tag="${escape(item.tag)}" title="${escape(item.tag)}"><span>${escape(item.tag)}</span><b>${item.count}</b></button>`).join('');
    document.querySelectorAll('[data-view]').forEach(button => { button.classList.toggle('active', !tag && button.dataset.view === view); button.setAttribute('aria-current', !tag && button.dataset.view === view ? 'page' : 'false'); });
    $('#viewTitle').innerHTML = `${escape(tag || viewNames[view])}<span id="viewCount">${totalRows} 篇</span>`;
    $('#listLabel').textContent = ($('#search').value.trim() ? '搜索结果' : '笔记')+' · '+totalRows+' 篇';
    const filters=[];
    if(view!=='all')filters.push(['view',viewNames[view]]);
    if(tag)filters.push(['tag',tag]);
    const sort=$('#sort');
    if(sort.value!=='updated')filters.push(['sort',sort.selectedOptions[0].textContent]);
    const active=$('#activeFilters');
    active.hidden=!filters.length;
    active.innerHTML=filters.map(([key,label])=>'<button type="button" data-clear-filter="'+key+'" aria-label="清除'+escape(label)+'"><span>'+escape(label)+'</span>'+icon('close')+'</button>').join('');

  }
  function renderLibrary() {
    let lastGroup='';
    const groupHeading=row=>{
      if(document.documentElement.dataset.grouping!=='on'||$('#sort').value==='title')return '';
      const date=new Date(row.deleted||($('#sort').value==='created'?row.created:row.updated));
      const now=new Date();
      const today=date.toDateString()===now.toDateString();
      const label=today?'今天':new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long'}).format(date);
      if(label===lastGroup)return '';
      lastGroup=label;
      return '<h3 class="note-period">'+escape(label)+'</h3>';
    };
    const sorted = rows;
    const focused = document.activeElement?.closest('#notesList [data-note]')?.dataset.note;
    $('#notesList').innerHTML = sorted.length ? sorted.map(row => groupHeading(row)+`<button class="note-card ${row.id === note?.id ? 'selected' : ''}" data-note="${escape(row.id)}" aria-current="${row.id === note?.id}"><div class="card-content"><div class="card-text"><span class="card-title">${row.favorite ? '<svg class="card-star" aria-label="已收藏"><use href="#i-star"/></svg>' : ''}${escape(row.title)}</span><span class="card-excerpt">${escape(row.excerpt || (row.imageCount ? '用照片记录的片刻。' : '还没有正文，继续写下去…'))}</span></div>${row.cover ? `<img class="card-photo" src="${imageURL(row.cover)}" alt="笔记照片缩略图" loading="lazy">` : '<span class="card-photo-slot" aria-hidden="true"></span>'}</div><div class="card-footer"><span>${shortDate(row.deleted || ($('#sort').value==='created' ? row.created : row.updated))}</span><span class="card-meta">${row.imageCount ? `${icon('image')}${row.imageCount}` : ''}${row.tags[0] ? `<span class="card-tag">${escape(row.tags[0])}</span>` : ''}</span></div></button>`).join('') + (totalRows>rows.length ? '<button class="load-more" data-load-more>继续浏览更多笔记</button>' : '') : `<div class="list-empty">${icon($('#search').value ? 'search' : 'book')}${$('#search').value ? '还没有找到这段思绪。<br>试试更短的关键词。' : view === 'favorites' ? '收藏值得常常回看的笔记。' : view === 'trash' ? '这里暂时没有笔记。' : '还没有笔记。<br>写下第一个想法吧。'}</div>`;
    if (focused) $('#notesList [data-note="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  }
  async function openNote(id, focusBody = false) {
    const serial = ++openSerial;
    await settle();
    let loaded = await api.get(id);
    await settle();
    if (note?.id === id && note.revision > loaded.revision) loaded = await api.get(id);
    if (serial !== openSerial) return;
    if(note && note.id!==id && await api.discardUntouched(note.id))await refreshLibrary();
    if (serial !== openSerial) return;
    let legacy;
    try { legacy=JSON.parse(localStorage.getItem(`draft:${id}`)); } catch {}
    const recovered=await api.recoverDraft(id,legacy);
    await settle();
    if (serial !== openSerial) return;
    if (note?.id === id && note.revision > loaded.revision) loaded = await api.get(id);
    if (serial !== openSerial) return;
    note = loaded;
    dirty = false;
    lastFocus = null;
    richSelection = null;
    if (recovered?.note) {
      note = { ...note, ...recovered.note };
      dirty = true;
      toast('已恢复上次未保存的草稿。');
    } else {
      discardDraft(id);
      if (recovered?.copyId) {
        await safe(refreshLibrary)();
        toast('已把冲突内容保存为独立的恢复笔记。');
      }
    }
    renderDocument(); renderLibrary();
    showCompactEditor(true);
    await api.setSetting('lastNote', id);
    $('#documentScroll').scrollTop = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (serial === openSerial && note?.id === id) $('#documentScroll').scrollTop = 0;
    }));
    if (dirty) markDirty();
    if (focusBody) $('#blocks .text-block')?.focus();
  }
  function renderDocument() {
    closeTagPicker();
    $('#document').hidden = !note;
    $('#emptyEditor').hidden = Boolean(note);
    const readonly = Boolean(note?.deleted);
    for (const control of document.querySelectorAll('[data-format],#paragraphStyle,#focusToggle')) { control.disabled = !note || readonly; if(control.hasAttribute('aria-pressed'))control.setAttribute('aria-pressed','false'); }
    if(!note || readonly) setFocusMode(false);
    $('#floatingFormat').hidden=true;
    for (const control of ['#favorite','#addImageTop','#moreButton']) $(control).disabled = !note || readonly;
    closePanel();
    $('#deleteNote').disabled = !note || readonly;
    if (!note) { updateWordCount(); status(''); return; }
    $('#title').value = note.title;
    $('#title').readOnly = readonly;
    $('#tagInput').hidden = readonly;
    $('#tagInput').value = '';
    $('#trashBanner').hidden = !readonly;
    $('#addImageBottom').hidden = readonly;
    $('#noteDate').textContent = new Date(note.created).toLocaleDateString('zh-CN', { year:'numeric', month:'long', day:'numeric' });
    $('#documentKind').textContent = readonly ? '最近删除' : '图文笔记';
    $('#favorite').classList.toggle('active', note.favorite);
    $('#favorite').setAttribute('aria-pressed',String(note.favorite));
    $('#favorite').setAttribute('aria-label', note.favorite ? '取消收藏' : '收藏笔记');
    $('#favorite').title = note.favorite ? '取消收藏' : '收藏笔记';
    status(readonly ? '只读' : dirty ? '待保存' : '已保存', dirty ? 'saving' : '');
    renderTags(); renderBlocks(); updateWordCount();
  }
  function renderTags() {
    $('#noteTags').innerHTML = note.tags.map(item => `<span class="note-tag">${escape(item)}${!note.deleted ? `<button data-remove-tag="${escape(item)}" aria-label="移除标签 ${escape(item)}">${icon('close')}</button>` : ''}</span>`).join('');
    $('#tagInput').hidden = Boolean(note.deleted) || note.tags.length >= 12;
    if ($('#tagInput').hidden) closeTagPicker();
    else if ($('#tagPicker').matches(':popover-open')) renderTagChoices();
  }
  function closeTagPicker() {
    tagPickerSerial++;
    if ($('#tagPicker').matches(':popover-open')) $('#tagPicker').hidePopover();
    $('#tagInput').setAttribute('aria-expanded', 'false');
    $('#tagInput').removeAttribute('aria-activedescendant');
    activeTagIndex = -1;
  }
  function positionTagPicker() {
    if (!$('#tagPicker').matches(':popover-open')) return;
    const anchor = $('#tagInput').getBoundingClientRect();
    const scrollRect = $('#documentScroll').getBoundingClientRect();
    if (anchor.bottom < scrollRect.top || anchor.top > scrollRect.bottom) { closeTagPicker(); return; }
    const picker = $('#tagPicker');
    const width = Math.min(280, innerWidth - 24);
    const below = innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    const height = Math.min(220, Math.max(below, above));
    picker.style.width = `${width}px`;
    picker.style.maxHeight = `${height}px`;
    picker.style.left = `${Math.max(12, Math.min(anchor.left, innerWidth - width - 12))}px`;
    picker.style.top = `${below >= Math.min(220, above) ? anchor.bottom + 6 : anchor.top - picker.offsetHeight - 6}px`;
  }
  function renderTagChoices() {
    if (!note || note.deleted || $('#tagInput').hidden) { closeTagPicker(); return; }
    const query = $('#tagInput').value.trim().toLocaleLowerCase();
    const choices = [...new Set([...knownTags, ...(stats?.tags || []).map(item => item.tag)])]
      .filter(item => !note.tags.includes(item) && item.toLocaleLowerCase().includes(query));
    $('#tagOptions').innerHTML = choices.length
      ? choices.map((item,index) => `<button id="tag-option-${index}" role="option" aria-selected="false" tabindex="-1" data-select-tag="${escape(item)}">${escape(item)}</button>`).join('')
      : `<p class="tag-picker-empty">${query ? '没有匹配标签，按回车创建。' : knownTags.length ? '已有标签都已添加，输入名称创建新标签。' : '输入名称并按回车，创建第一个标签。'}</p>`;
    activeTagIndex = -1;
    $('#tagInput').removeAttribute('aria-activedescendant');
    if (!$('#tagPicker').matches(':popover-open')) $('#tagPicker').showPopover();
    $('#tagInput').setAttribute('aria-expanded', 'true');
    positionTagPicker();
  }
  async function openTagPicker() {
    if (!note || note.deleted || $('#tagInput').hidden) return;
    const serial = ++tagPickerSerial, id = note.id;
    const savedTags = await api.listTags();
    if (serial !== tagPickerSerial || note?.id !== id || document.activeElement !== $('#tagInput')) return;
    knownTags = [...new Set([...knownTags, ...savedTags])];
    renderTagChoices();
  }
  function renderBlocks() {
    if (!note) return;
    $('#blocks').innerHTML = note.blocks.map((block, index) => block.type === 'text'
      ? `<div class="text-block rich-text" data-block="${block.id}" role="textbox" aria-multiline="true" aria-label="正文段落 ${index+1}" spellcheck="false" data-placeholder="${index === 0 ? '写下你的灵感，或整理今天学到的东西…' : '在照片之后，继续写下去…'}" contenteditable="${note.deleted ? 'false' : 'true'}"></div>`
      : `<figure class="image-block" data-block="${block.id}"><div class="image-frame"><button class="image-open" type="button" aria-label="放大查看图片"><img src="${imageURL(block.mediaId)}" data-image="${block.mediaId}" alt="${escape(block.caption || '笔记照片')}" loading="lazy"></button>${!note.deleted ? `<div class="image-controls"><button class="icon-button" data-remove-image="${block.id}" aria-label="从笔记移除图片" title="从笔记移除图片">${icon('close')}</button></div>` : ''}</div><textarea class="image-caption" maxlength="2000" data-caption="${block.id}" aria-label="照片说明" placeholder="给照片留一句说明…" ${note.deleted ? 'readonly' : ''}></textarea></figure>`).join('');
    for (const block of note.blocks) {
      const input = block.type === 'text' ? $(`.text-block[data-block="${block.id}"]`) : $(`textarea[data-caption="${block.id}"]`);
      if (block.type === 'text') { input.innerHTML = typeof block.html === 'string' ? rich.sanitize(block.html) : rich.fromText(block.text); updateEmptyText(input); }
      else { input.value = block.caption; }
    }
    richSelection = null;
  }
  function updateWordCount() {
    const text = note?.blocks.map(block => block.type === 'text' ? block.text : block.caption).join('') || '';
    const count = Array.from(text.replace(/\s/g, '')).length;
    const images = note?.blocks.filter(block => block.type === 'image').length || 0;
    $('#wordCount').textContent = `${count.toLocaleString()} 字${images ? ` · ${images} 张照片` : ''}`;
    $('#noteType').textContent = images ? `文字与 ${images} 张照片` : '一篇笔记';
  }
  async function changeView(nextView, nextTag = '', keepQuery=false) {
    await settle();
    view = nextView; tag = nextTag; if(!keepQuery)$('#search').value = '';
    await refreshLibrary({reset:true});
    if (rows.length) {
      const keepList=narrow.matches&&!compactEditing;
      await openNote(rows[0].id);
      if(keepList)showCompactEditor(false);
    } else { note = null; dirty = false; showCompactEditor(false); renderDocument(); renderLibrary(); }
  }
  async function createNote() {
    if(creatingNote)return;
    creatingNote=true;
    try{
      await settle();
      const initialTags=tag?[tag]:[];
      const created=await api.create({tags:initialTags,provisional:true});
      view='all';tag='';$('#search').value='';
      await refreshLibrary({reset:true});await openNote(created.id,true);
    }finally{creatingNote=false;}
  }
  function addTags() {
    if (!note || note.deleted) return;
    const additions = $('#tagInput').value.split(/[,，;；\n]/).map(item => item.trim().slice(0,30)).filter(Boolean);
    $('#tagInput').value = '';
    if (!additions.length) return;
    note.tags = [...new Set([...note.tags, ...additions])].slice(0,12);
    knownTags = [...new Set([...knownTags, ...note.tags])];
    renderTags(); markDirty();
  }
  function rememberFocus(target) {
    const editor = target.closest?.('.rich-text');
    if (!editor) return;
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return;
    richSelection = { blockId:editor.dataset.block, range:range.cloneRange() };
    const prefix = range.cloneRange(); prefix.selectNodeContents(editor); prefix.setEnd(range.startContainer, range.startOffset);
    lastFocus = { blockId:editor.dataset.block, position:prefix.toString().length };
  }
  function updateEmptyText(editor) {
    editor.classList.toggle('is-empty', !rich.toText(editor.innerHTML).trim() && !editor.querySelector('ol,ul'));
  }
  function saveRichBlock(editor) {
    const block = note?.blocks.find(block => block.id === editor.dataset.block);
    if (!block || note.deleted) return;
    const html = rich.sanitize(editor.innerHTML), text = rich.toText(html);
    updateEmptyText(editor);
    if (block.html !== html || block.text !== text) { block.html = html; block.text = text; markDirty(); }
  }
  const formatButtons = [...document.querySelectorAll('[data-format]')];
  const floatingFormat = $('#floatingFormat');
  function updateFormatState() {
    const selection = getSelection();
    const editor = selection.anchorNode?.parentElement?.closest('.rich-text') ||
      (selection.anchorNode instanceof Element && selection.anchorNode.closest('.rich-text'));
    floatingFormat.hidden = true;
    if (!editor || !note || note.deleted || composingEditor || document.querySelector('dialog[open]')) return;
    rememberFocus(editor);
    const block = String(document.queryCommandValue('formatBlock')).toUpperCase();
    $('#paragraphStyle').value = ['H1','H2','H3'].includes(block) ? block : 'P';
    for (const button of formatButtons) {
      const command = button.dataset.format;
      if (['bold','italic','underline','strikeThrough','insertOrderedList','insertUnorderedList'].includes(command)) {
        button.setAttribute('aria-pressed',String(document.queryCommandState(command)));
      }
    }
    if (selection.isCollapsed || !editor.contains(selection.focusNode)) return;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    const region = $('#documentScroll').getBoundingClientRect();
    if(rect.top<region.top || rect.bottom>region.bottom) return;
    floatingFormat.hidden = false;
    const width=floatingFormat.offsetWidth;
    floatingFormat.style.left=Math.max(8,Math.min(innerWidth-width-8,rect.left))+'px';
    const height=floatingFormat.offsetHeight;
    const above=rect.top-height-8;
    const below=rect.bottom+8;
    floatingFormat.style.top=Math.max(8,Math.min(innerHeight-height-8,above>=region.top?above:below))+'px';
  }
  function formatText(command, value=null) {
    if (!note || note.deleted || composingEditor) return;
    rememberFocus(document.activeElement);
    const editor = richSelection ? $('.rich-text[data-block="'+CSS.escape(richSelection.blockId)+'"]') : $('.rich-text');
    if (!editor) return;
    const bookmark = richSelection?.range;
    editor.focus({preventScroll:true});
    const selection = getSelection();
    const range = bookmark && editor.contains(bookmark.startContainer) && editor.contains(bookmark.endContainer) ? bookmark : document.createRange();
    if(range!==bookmark){range.selectNodeContents(editor);range.collapse(false);}
    selection.removeAllRanges();selection.addRange(range);
    if(command==='createLink' && !value){
      const existing = range.collapsed && selection.anchorNode?.parentElement?.closest('a[href]');
      if(existing && editor.contains(existing)) range.selectNodeContents(existing);
      linkSelection={noteId:note.id,blockId:editor.dataset.block,range:range.cloneRange()};
      floatingFormat.hidden=true;
      $('#linkError').textContent='';
      $('#linkInput').value=existing?.getAttribute('href') || '';
      $('#linkDialog').showModal();$('#linkInput').focus();
      return;
    }
    if(command==='task') {
      if(!document.queryCommandState('insertUnorderedList'))document.execCommand('insertUnorderedList');
      const item=selection.anchorNode?.parentElement?.closest('li');
      if(item && editor.contains(item))item.dataset.task='todo';
    } else if(command==='createLink' && selection.isCollapsed) {
      document.execCommand('insertHTML',false,'<a href="'+escape(value)+'">'+escape(value)+'</a>');
    } else if (['P','H1','H2','H3','BLOCKQUOTE','PRE'].includes(command)) {
      document.execCommand('formatBlock',false,command);
    } else {
      document.execCommand(command,false,value);
    }
    saveRichBlock(editor);rememberFocus(editor);updateFormatState();
  }
  for (const button of formatButtons) {
    button.addEventListener('pointerdown',event=>event.preventDefault());
    button.addEventListener('click',()=>{if(button.closest('.command-panel'))closePanel();formatText(button.dataset.format);});
  }
  $('#paragraphStyle').addEventListener('change',event=>formatText(event.target.value));
  $('#linkForm').addEventListener('submit',event=>{
    event.preventDefault();
    const url=rich.link($('#linkInput').value.trim());
    if(!url){$('#linkError').textContent='请输入 http、https 或 mailto 链接。';return;}
    if(linkSelection?.noteId!==note?.id)return;
    const {blockId,range}=linkSelection;
    $('#linkDialog').close();richSelection={blockId,range};formatText('createLink',url);
  });
  document.addEventListener('selectionchange',updateFormatState);
  $('#documentScroll').addEventListener('scroll',()=>{floatingFormat.hidden=true;});
  function toggleTask(item,editor) {
    item.dataset.task=item.dataset.task==='done'?'todo':'done';
    saveRichBlock(editor);
  }
  const markdown = new Map([['#','H1'],['##','H2'],['###','H3'],['-','insertUnorderedList'],['1.','insertOrderedList'],['[]','task'],['>','BLOCKQUOTE'],[String.fromCharCode(96).repeat(3),'PRE']]);
  $('#blocks').addEventListener('keydown',event=>{
    const editor=event.target.closest('.rich-text');
    if(!editor || note?.deleted || event.isComposing || composingEditor)return;
    const selection=getSelection();
    if(event.altKey && event.key==='Enter'){
      const item=selection.anchorNode?.parentElement?.closest('li[data-task]');
      if(item){event.preventDefault();toggleTask(item,editor);}
      return;
    }
    if(event.key===' ' && !event.ctrlKey && !event.metaKey && selection.isCollapsed && selection.anchorNode?.nodeType===3){
      const node=selection.anchorNode;
      const parent=node.parentElement;
      if(!parent.closest('pre,li') && (parent===editor||['DIV','P'].includes(parent.tagName)) && (!node.previousSibling||node.previousSibling.nodeName==='BR')){
        const command=markdown.get(node.data.slice(0,selection.anchorOffset));
        if(command){event.preventDefault();const range=selection.getRangeAt(0);range.setStart(node,0);document.execCommand('delete');rememberFocus(editor);formatText(command);}
      }
    }
    if(!(event.ctrlKey||event.metaKey))return;
    const command=event.shiftKey ? {Digit7:'insertOrderedList',Digit8:'insertUnorderedList'}[event.code]
      : {b:'bold',i:'italic',u:'underline'}[event.key.toLowerCase()];
    if(command){event.preventDefault();formatText(command);}
  });
  $('#blocks').addEventListener('paste', event => {
    const editor = event.target.closest('.rich-text');
    if (!editor || note?.deleted || clipboardImageFiles(event.clipboardData).length) return;
    event.preventDefault();
    const html = event.clipboardData.getData('text/html');
    document.execCommand('insertHTML', false, html ? rich.sanitize(html) : rich.fromText(event.clipboardData.getData('text/plain')));
    saveRichBlock(editor); rememberFocus(editor);
  });
  async function insertImages(files) {
    if (uploadPromise) { toast('正在保存图片，请稍等。'); return; }
    const selected = Array.from(files).filter(file => /^image\/(jpeg|png|webp|gif)$/.test(file.type) || /\.(jpe?g|png|webp|gif)$/i.test(file.name));
    if (!selected.length) { toast('请选择 JPG、PNG、WebP 或 GIF 图片。', true); return; }
    if (selected.some(file => file.size > 25 * 1024 * 1024)) { toast('单张图片需小于 25 MB。', true); return; }
    if (note?.deleted) { toast('请先恢复这篇笔记。'); return; }
    if (!note) await createNote();
    const noteId = note.id;
    const focus = lastFocus ? { ...lastFocus } : null;
    const imageRange = richSelection?.range.cloneRange();
    uploadPromise = (async () => {
      const blocks = [];
      $('#addImageTop').disabled = true; $('#addImageBottom').disabled = true;
      status('保存照片…', 'saving');
      try {
        for (const file of selected) {
          const image = await api.addImage(new Uint8Array(await file.arrayBuffer()), file.name);
          blocks.push({ id: newId(), type:'image', mediaId:image.id, caption:'' });
        }
        if (note?.id !== noteId) throw new Error('笔记已切换，请重新添加图片。');
        let index = focus ? note.blocks.findIndex(block => block.id === focus.blockId) : -1;
        if (index < 0) index = note.blocks.findLastIndex(block => block.type === 'text');
        if (index < 0) { note.blocks.push(...blocks, { id:newId(), type:'text', text:'' }); }
        else {
          const block = note.blocks[index], editor = $(`.rich-text[data-block="${block.id}"]`);
          let before = block.html ?? rich.fromText(block.text), after = '';
          if (focus?.blockId === block.id && imageRange && editor?.contains(imageRange.startContainer)) {
            const left = document.createRange(), right = document.createRange();
            left.selectNodeContents(editor); left.setEnd(imageRange.startContainer, imageRange.startOffset);
            right.selectNodeContents(editor); right.setStart(imageRange.startContainer, imageRange.startOffset);
            const container = document.createElement('div'); container.append(left.cloneContents()); before = container.innerHTML;
            container.replaceChildren(right.cloneContents()); after = container.innerHTML;
          }
          note.blocks.splice(index, 1, rich.block(before, block.id), ...blocks, rich.block(after, newId()));
        }
        showCompactEditor(true);
        renderBlocks(); markDirty();
        const following = note.blocks[note.blocks.findIndex(block => block.id === blocks.at(-1).id) + 1];
        if (following?.type === 'text') { const target = $(`.text-block[data-block="${following.id}"]`); target.focus(); target.scrollIntoView({ block:'nearest', behavior:'smooth' }); }
        toast(selected.length === 1 ? '照片已放进笔记。' : `${selected.length} 张照片已放进笔记。`);
      } finally { uploadPromise = null; $('#addImageTop').disabled = false; $('#addImageBottom').disabled = false; if (!dirty) status('已保存'); }
    })();
    return uploadPromise;
  }
  function clipboardImageFiles(clipboard) {
    const files = [...(clipboard?.files || [])].filter(file => file.type?.startsWith('image/'));
    if (files.length) return files;
    return [...(clipboard?.items || [])]
      .filter(item => item.kind === 'file' && item.type?.startsWith('image/'))
      .map(item => item.getAsFile()).filter(Boolean);
  }

  $('#newNote').addEventListener('click', safe(createNote));
  $('#emptyNew').addEventListener('click', safe(createNote));
  $('#alwaysOnTop').addEventListener('click', safe(async () => { windowState = await api.setAlwaysOnTop(!windowState.alwaysOnTop); renderWindowState(); }));
  $('#compactToggle').addEventListener('click', safe(async () => {
    await settle();
    windowState = await api.setCompactMode(!windowState.compact);
    renderWindowState();
    showCompactEditor(Boolean(note));
  }));
  $('#compactBack').addEventListener('click', safe(async () => {
    await settle();
    if(note && await api.discardUntouched(note.id)){
      note=null;
      renderDocument();
      await refreshLibrary();
    }
    setFocusMode(false);
    showCompactEditor(false);
    $('#search').focus();
  }));
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', safe(() => changeView(button.dataset.view))));
  $('#tagList').addEventListener('click', safe(event => { const button = event.target.closest('[data-tag]'); if (button) return changeView('all', button.dataset.tag); }));
  $('#notesList').addEventListener('click', safe(event => { const more=event.target.closest('[data-load-more]'); if (more) return loadMore(more); const button = event.target.closest('[data-note]'); if (button && (button.dataset.note !== note?.id || (narrow.matches && !compactEditing))) return openNote(button.dataset.note); }));
  $('#search').addEventListener('input', () => {
    clearTimeout(queryTimer);
    refreshSerial++;
    queryTimer = setTimeout(safe(() => refreshLibrary({reset:true,searchOnly:true})),85);
  });
  $('#sort').addEventListener('change',safe(() => refreshLibrary({reset:true})));
  $('#viewFilter').addEventListener('change',safe(() => changeView($('#viewFilter').value,tag,true)));
  $('#tagFilter').addEventListener('change',safe(() => changeView(view,$('#tagFilter').value,true)));
  $('#clearSearch').addEventListener('click',safe(async () => {
    $('#search').value='';
    $('#search').focus();
    await refreshLibrary({reset:true});
  }));
  $('#search').addEventListener('keydown',safe(async event => {
    if(event.isComposing)return;
    if(event.key==='ArrowDown'){event.preventDefault();$('#notesList .note-card')?.focus();}
    if(event.key==='Enter'){event.preventDefault();clearTimeout(queryTimer);await refreshLibrary({reset:true});if(rows[0])await openNote(rows[0].id);}
    if(event.key==='Escape'&&$('#search').value){event.preventDefault();$('#clearSearch').click();}
  }));
  $('#notesList').addEventListener('keydown',event=>{
    const card=event.target.closest('[data-note]');
    if(!card||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();
    const buttons=[...document.querySelectorAll('#notesList .note-card')];
    const index=buttons.indexOf(card);
    const next={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:buttons.length-1}[event.key];
    buttons[next]?.focus();
  });
  $('#title').addEventListener('input', event => {
    if (!note || note.deleted || event.isComposing) return;
    const title=$('#title');
    const value=title.value.replace(/[\r\n]+/g,' ');
    if(title.value!==value)title.value=value;
    note.title=value;markDirty();
  });
  $('#title').addEventListener('compositionend',()=>$('#title').dispatchEvent(new Event('input')));
  $('#title').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();$('.rich-text')?.focus();}
  });
  $('#activeFilters').addEventListener('click',safe(event=>{
    const key=event.target.closest('[data-clear-filter]')?.dataset.clearFilter;
    if(key==='view')return changeView('all',tag,true);
    if(key==='tag')return changeView(view,'',true);
    if(key==='sort'){$('#sort').value='updated';return refreshLibrary({reset:true});}
  }));
  $('#blocks').addEventListener('compositionstart', event => {
    composingEditor = event.target;
    clearTimeout(saveTimer);
  });
  $('#blocks').addEventListener('compositionend', event => {
    composingEditor = null;
    event.target.dispatchEvent(new Event('input', { bubbles:true }));
  });
  $('#blocks').addEventListener('input', event => {
    const target = event.target;
    if (!note || note.deleted || event.isComposing || composingEditor === target) return;
    if (target.classList.contains('rich-text')) { saveRichBlock(target); rememberFocus(target); updateFormatState(); return; }
    if (!(target instanceof HTMLTextAreaElement)) return;
    const block = note.blocks.find(block => block.id === (target.dataset.block || target.dataset.caption));
    if (!block) return;
    if (target.dataset.caption) block.caption = target.value; else block.text = target.value;
    rememberFocus(target); markDirty();
  });
  for (const name of ['focusin','click','keyup','focusout']) $('#blocks').addEventListener(name, event => rememberFocus(event.target));
  $('#blocks').addEventListener('click', event => {
    const editor=event.target.closest('.rich-text');
    const link=event.target.closest('a[href]');
    if(link && editor){event.preventDefault();if(event.ctrlKey || event.metaKey || note?.deleted)safe(()=>api.openLink(link.href))();return;}
    const task=event.target.closest('li[data-task]');
    if(task && editor && !note?.deleted && event.clientX-task.getBoundingClientRect().left<24){toggleTask(task,editor);return;}
    const remove = event.target.closest('[data-remove-image]');
    if (remove && note && !note.deleted) {
      const index = note.blocks.findIndex(block => block.id === remove.dataset.removeImage);
      note.blocks.splice(index, 1);
      if (note.blocks[index-1]?.type === 'text' && note.blocks[index]?.type === 'text') {
        const before = note.blocks[index-1], after = note.blocks[index];
        const html = (before.html ?? rich.fromText(before.text)) + (before.text && after.text ? '<div><br></div>' : '') + (after.html ?? rich.fromText(after.text));
        Object.assign(before, rich.block(html, before.id));
        note.blocks.splice(index,1);
      }
      renderBlocks(); markDirty(); return;
    }
    const image = event.target.closest('[data-image]') || event.target.closest('.image-open')?.querySelector('img');
    if (image) {
      const block = note.blocks.find(block => block.id === image.closest("figure").dataset.block);
      $('#lightboxImage').src = image.src;
      $('#lightboxImage').alt = block?.caption || '笔记照片';
      $('#lightboxCaption').textContent = block?.caption || '';
      $('#lightbox').showModal();
      resizeImage(1);
    }
  });
  let imageZoom=1;
  function resizeImage(level){
    const image=$('#lightboxImage');
    imageZoom=Math.min(4,Math.max(1,level));
    image.style.maxWidth=imageZoom===1?'':'none';
    image.style.maxHeight=imageZoom===1?'':'none';
    image.style.width=imageZoom===1?'':Math.round(Math.min(innerWidth*.8,image.naturalWidth)*imageZoom)+'px';
    $('#imageScale').textContent=imageZoom===1?'适合窗口':Math.round(imageZoom*100)+'%';
    $('#zoomOut').disabled=imageZoom===1;
    $('#zoomIn').disabled=imageZoom===4;
  }
  $('#zoomOut').addEventListener('click',()=>resizeImage(imageZoom-.5));
  $('#zoomIn').addEventListener('click',()=>resizeImage(imageZoom+.5));
  $('#zoomReset').addEventListener('click',()=>resizeImage(1));
  $('#noteTags').addEventListener('click', event => { const button = event.target.closest('[data-remove-tag]'); if (button && note && !note.deleted) { note.tags = note.tags.filter(tag => tag !== button.dataset.removeTag); renderTags(); markDirty(); } });
  $('#tagInput').addEventListener('focus', safe(openTagPicker));
  $('#tagInput').addEventListener('click', safe(() => { if (!$('#tagPicker').matches(':popover-open')) return openTagPicker(); }));
  $('#tagInput').addEventListener('input', renderTagChoices);
  $('#tagInput').addEventListener('keydown', event => {
    if (event.isComposing) return;
    const options = [...document.querySelectorAll('#tagOptions [data-select-tag]')];
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length && $('#tagPicker').matches(':popover-open')) {
      event.preventDefault();
      activeTagIndex = activeTagIndex < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1) : (activeTagIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options.forEach((option,index) => option.setAttribute('aria-selected', String(index === activeTagIndex)));
      $('#tagInput').setAttribute('aria-activedescendant', options[activeTagIndex].id);
      options[activeTagIndex].scrollIntoView({ block:'nearest' });
    } else if (event.key === 'Escape') { event.preventDefault(); closeTagPicker(); }
    else if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      if (event.key === 'Enter' && activeTagIndex >= 0 && options[activeTagIndex]) $('#tagInput').value = options[activeTagIndex].dataset.selectTag;
      addTags();
    }
  });
  $('#tagInput').addEventListener('blur', closeTagPicker);
  $('#tagPicker').addEventListener('pointerdown', event => { if (event.target.closest('[data-select-tag]')) event.preventDefault(); });
  $('#tagPicker').addEventListener('click', event => {
    const button = event.target.closest('[data-select-tag]');
    if (!button || !note || note.deleted) return;
    $('#tagInput').value = button.dataset.selectTag;
    addTags();
  });
  document.addEventListener('pointerdown', event => { if (!event.target.closest('#tagPicker') && event.target !== $('#tagInput')) closeTagPicker(); });
  $('#documentScroll').addEventListener('scroll', positionTagPicker);
  window.addEventListener('resize', positionTagPicker);
  $('#favorite').addEventListener('click', () => { if (!note || note.deleted) return; note.favorite = !note.favorite; $('#favorite').setAttribute('aria-pressed',String(note.favorite)); $('#favorite').classList.toggle('active', note.favorite); $('#favorite').setAttribute('aria-label', note.favorite ? '取消收藏' : '收藏笔记'); $('#favorite').title = note.favorite ? '取消收藏' : '收藏笔记'; markDirty(); });
  for (const id of ['#addImageTop','#addImageBottom']) $(id).addEventListener('click', () => { $('#imageInput').value = ''; $('#imageInput').click(); });
  $('#imageInput').addEventListener('change', safe(event => insertImages(event.target.files)));
  document.addEventListener('paste', safe(event => {
    const files = clipboardImageFiles(event.clipboardData);
    if (files.length && !document.querySelector('dialog[open]')) { event.preventDefault(); return insertImages(files); }
  }));
  document.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
  $('.workspace').addEventListener('dragenter', event => {
    if (event.dataTransfer?.types.includes('Files') && !note?.deleted) { event.preventDefault(); $('#dropOverlay').hidden = false; }
  });
  $('.workspace').addEventListener('dragleave', event => {
    if (!$('.workspace').contains(event.relatedTarget)) $('#dropOverlay').hidden = true;
  });
  $('.workspace').addEventListener('drop', safe(event => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault(); $('#dropOverlay').hidden = true;
    return insertImages(files);
  }));
  document.addEventListener('drop', event => event.preventDefault());
  document.querySelectorAll('[data-proxy]').forEach(button=>button.addEventListener('click',()=>{
    closePanel();
    $('#'+button.dataset.proxy).click();
  }));
  $('#fullscreenToggle').addEventListener('click',safe(async()=>{closePanel();await api.toggleFullScreen();}));
  $('#deleteNote').addEventListener('click',()=>{closePanel();$('#deleteDialog').showModal();});
  $('#confirmDelete').addEventListener('click', safe(async () => {
    await settle(); const id = note.id; await api.remove(id); discardDraft(id); note = null;
    $('#deleteDialog').close(); await refreshLibrary();
    if (rows.length) await openNote(rows[0].id); else renderDocument();
    toast('已移到最近删除，可以随时恢复。');
  }));
  $('#restoreNote').addEventListener('click', safe(async () => { const id = note.id; await api.restore(id); await changeView('all'); await openNote(id); toast('笔记已恢复。'); }));
  $('#permanentDeleteNote').addEventListener('click', () => {
    if (!note?.deleted) return;
    permanentDeleteId = note.id;
    $('#permanentDeleteTitle').textContent = note.title.trim() || '未命名笔记';
    $('#permanentDeleteDialog').showModal();
    $('#cancelPermanentDelete').focus();
  });
  $('#permanentDeleteDialog').addEventListener('close', () => { permanentDeleteId = null; });
  $('#confirmPermanentDelete').addEventListener('click', safe(async () => {
    const id = permanentDeleteId;
    if (!id || $('#confirmPermanentDelete').disabled) return;
    $('#confirmPermanentDelete').disabled = true;
    try {
      await settle();
      const result = await api.permanentlyDelete(id);
      discardDraft(id);
      if (note?.id === id) { note = null; dirty = false; renderDocument(); }
      $('#permanentDeleteDialog').close();
      await refreshLibrary();
      if (rows.length) await openNote(rows[0].id);
      else { showCompactEditor(false); renderDocument(); }
      toast(result.pendingImages ? '笔记已彻底删除。有照片暂时被占用，下次打开时会继续清理。' : '笔记已彻底删除。');
    } finally { $('#confirmPermanentDelete').disabled = false; }
  }));
  document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { const rect = dialog.getBoundingClientRect(); if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close(); }));
  function applyTheme(theme) {
    currentTheme = ['paper', 'forest', 'ink', 'night', 'electric', 'berry'].includes(theme) ? theme : 'paper';
    document.documentElement.dataset.theme = currentTheme;
    try { localStorage.setItem('shinian:theme', currentTheme); } catch {}
    document.querySelectorAll('[data-theme-choice]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === currentTheme));
    });
  }
  $('#themeChoices').addEventListener('click', safe(async event => {
    const button = event.target.closest('[data-theme-choice]');
    if (!button || button.disabled || button.dataset.themeChoice === currentTheme) return;
    const previous = currentTheme;
    const choices = document.querySelectorAll('[data-theme-choice]');
    choices.forEach(choice => { choice.disabled = true; });
    applyTheme(button.dataset.themeChoice);
    try { await api.setSetting('theme', currentTheme); }
    catch (error) { applyTheme(previous); throw error; }
    finally { choices.forEach(choice => { choice.disabled = false; }); }
  }));
  let focusSession=null;
  function setFocusMode(enabled) {
    const active=Boolean(enabled && note && !note.deleted);
    const before=document.body.classList.contains('focus-mode');
    if(active===before)return;
    const scroll=$('#documentScroll');
    if(active)focusSession={id:note.id,top:scroll.scrollTop,origin:document.activeElement};
    const previous=focusSession;
    document.body.classList.toggle('focus-mode',active);
    $('#focusToggle').setAttribute('aria-pressed',String(active));
    if(active){
      scroll.scrollTop=previous.top;
      if(!scroll.contains(previous.origin))$('#focusExit').focus({preventScroll:true});
    } else {
      focusSession=null;
      if(previous?.id===note?.id)scroll.scrollTop=previous.top;
      if(document.activeElement===$('#focusExit')||document.activeElement===document.body){
        const target=previous?.origin?.getClientRects().length ? previous.origin : narrow.matches ? $('#moreButton') : $('#focusToggle');
        target.focus({preventScroll:true});
      }
    }
    floatingFormat.hidden=true;
  }
  $('#focusToggle').addEventListener('click',()=>setFocusMode(!document.body.classList.contains('focus-mode')));
  $('#focusExit').addEventListener('click',()=>setFocusMode(false));
  document.querySelectorAll('[data-settings-tab]').forEach(button=>button.addEventListener('click',()=>{
    document.querySelectorAll('[data-settings-tab]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
    document.querySelectorAll('[data-settings-panel]').forEach(panel=>{panel.hidden=panel.dataset.settingsPanel!==button.dataset.settingsTab;});
    $('#backupDialog').classList.add('settings-detail');
    $('.settings-scroll').scrollTop=0;
  }));
  $('#settingsBack').addEventListener('click',()=>{
    $('#backupDialog').classList.remove('settings-detail');
    $('[data-settings-tab][aria-pressed=true]').focus();
  });
  $('#settingsPin').addEventListener('click',()=>$('#alwaysOnTop').click());
  $('#settingsCompact').addEventListener('click',()=>$('#compactToggle').click());
  const prefDefaults={density:'standard',editorFont:'16',uiZoom:'1',documentLeading:'1.75',readingWidth:'720',timeGrouping:'off'};
  function applyPreference(key,value){
    if(key==='density')document.documentElement.dataset.density=value;
    if(key==='documentLeading')document.documentElement.style.setProperty('--document-leading',value);
    if(key==='readingWidth')document.documentElement.dataset.readingLayout={'640':'focus','840':'full'}[value] || 'standard';
    if(key==='timeGrouping'){document.documentElement.dataset.grouping=value;renderLibrary();}
    if(key==='editorFont')document.documentElement.style.setProperty('--editor-size',value+'px');
  }
  document.querySelectorAll('[data-preference]').forEach(input=>input.addEventListener('change',safe(async()=>{
    const key=input.dataset.preference;
    await api.setSetting(key,input.value);
    applyPreference(key,input.value);
  })));
  const openSettings = safe(async () => {
    await settle(); const [info, counts] = await Promise.all([api.info(),api.stats()]);
    $('#dataLocation').textContent = info.directory;
    $('#appVersion').textContent = info.version;
    $('#quickKeyState').textContent = await api.quickKeyAvailable() ? 'Ctrl+Alt+J 呼出小窗并新建笔记。在小窗中再按一次，保存并隐藏。' : '全局快捷键未注册。应用内可用 Ctrl+N。';
    $('#autoBackupState').textContent = info.backupState || '';
    $('#backupDialog').classList.remove('settings-detail');
    $('#toast').hidden=true;
    $('#backupNotes').textContent = counts.total;
    if (!$('#backupDialog').open) $('#backupDialog').showModal();
  });
  $('#backupButton').addEventListener('click', openSettings);
  $('#settingsButton').addEventListener('click', openSettings);
  async function backupAction(id, action) {
    const buttons = [$('#exportBackup'),$('#importBackup')];
    buttons.forEach(button=>{button.disabled=true;});
    $(id).setAttribute('aria-busy','true');
    try { await settle(); return await action(); }
    finally {
      buttons.forEach(button=>{button.disabled=false;});
      $(id).removeAttribute('aria-busy');
    }
  }
  $('#exportBackup').addEventListener('click', safe(async () => {
    const result = await backupAction('#exportBackup', () => api.exportBackup());
    if (result) toast(`备份完成：${result.count} 篇笔记、${result.images} 张照片。`);
  }));
  $('#importBackup').addEventListener('click', safe(async () => {
    const result = await backupAction('#importBackup', () => api.importBackup());
    if (result) {
      const current = note?.id;
      await refreshLibrary();
      if (current) await openNote(current); else if (rows.length) await openNote(rows[0].id);
      $('#backupNotes').textContent = stats.total;
      toast(`已导入 ${result.count} 篇笔记。${result.kept ? `保留本机较新或同版本笔记 ${result.kept} 篇。` : ''}`);
    }
  }));
  $('#openLibrary').addEventListener('click', safe(() => api.openLibrary()));
  document.addEventListener('keydown', safe(async event => {
    if(event.isComposing)return;
    if(event.key==='Escape' && activePanel){event.preventDefault();closePanel(true);return;}
    if(event.key==='F11'&&!document.querySelector('dialog[open]')){event.preventDefault();await api.toggleFullScreen();return;}
    if(event.key==='Escape' && !document.querySelector('dialog[open]') && document.body.classList.contains('focus-mode')) setFocusMode(false);
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if(event.shiftKey && event.key.toLowerCase()==='f' && !document.querySelector('dialog[open]')){event.preventDefault();$('#focusToggle').click();}
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); if (!document.querySelector('dialog[open]')) { setFocusMode(false); if(narrow.matches)showCompactEditor(false); $('#search').focus(); $('#search').select(); } }
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); if (!document.querySelector('dialog[open]')) await createNote(); }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); await settle(); toast('笔记已保存。'); }
    }
  }));
  api.onQuickNote(safe(async()=>{
    if(document.querySelector('dialog[open]'))return;
    if(!windowState.compact){windowState=await api.setCompactMode(true);renderWindowState();}
    await createNote();
  }));
  api.onPrepareHide(safe(async()=>{
    if(document.querySelector('dialog[open]')) return;
    await settle();
    await api.hideCompact();
  }));
  api.onPrepareClose(async () => { try { await settle(); if(note)await api.discardUntouched(note.id); api.readyToClose(true); } catch (error) { toast(`保存尚未完成，窗口保持打开。\n${error.message}`,true); api.readyToClose(false); } });
  window.addEventListener('beforeunload', event => {
    if (!dirty && !savePromise && !uploadPromise) return;
    event.preventDefault(); event.returnValue = false;
    settle().then(() => api.readyToClose(true)).catch(error => toast(`保存尚未完成，窗口保持打开。\n${error.message}`,true));
  });
  safe(async () => {
    const [state, theme] = await Promise.all([api.getWindowState(), api.getSetting('theme')]);
    windowState = state;
    applyTheme(theme);
    await Promise.all([...document.querySelectorAll('[data-preference]')].map(async input=>{const key=input.dataset.preference;const value=await api.getSetting(key);input.value=[...input.options].some(option=>option.value===value)?value:prefDefaults[key];applyPreference(key,input.value);}));
    renderWindowState();
    await refreshLibrary();
    const last = await api.getSetting('lastNote');
    let selected = rows.find(row => row.id === last);
    if (!selected && last) {
      const previous = await api.get(last).catch(() => null);
      if (previous && !previous.deleted) selected = previous;
    }
    selected ||= rows[0];
    if (selected) await openNote(selected.id); else renderDocument();
    setTimeout(safe(async()=>{
      const protectedIds = [];
      for(const key of Object.keys(localStorage)){
        if(!key.startsWith('draft:')) continue;
        const draft = JSON.parse(localStorage.getItem(key));
        for(const block of draft?.blocks || []) if(block.type==='image') protectedIds.push(block.mediaId);
      }
      await api.collectOrphanedMedia(protectedIds);
    }),10000);
  })();
})();

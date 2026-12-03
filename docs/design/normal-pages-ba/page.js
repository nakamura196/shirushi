(() => {
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const stage = document.getElementById('stage');
  const swapbar = document.getElementById('swapbar');
  const state = { tab: 'project', view: 'side', show: 'after', go: 'shu', dark: false };
  const root = document.documentElement;
  state.dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const narrow = () => matchMedia('(max-width: 1000px)').matches;

  function fit() {
    const clip = stage.querySelector('.clip');
    if (clip && stage.dataset.view === 'side') stage.style.setProperty('--z', String(clip.clientWidth / 1040));
  }
  function render() {
    const view = narrow() ? 'swap' : state.view;
    stage.dataset.view = view;
    swapbar.hidden = view !== 'swap';
    $$('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== state.tab; });
    $$('[data-notes]').forEach((n) => { n.hidden = n.dataset.notes !== state.tab; });
    $$('.frame').forEach((f) => { f.hidden = view === 'swap' && f.dataset.side !== state.show; });
    $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
    $$('[data-view]').forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(b.dataset.view === state.view)); });
    $$('[data-show]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === state.show)));
    $$('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.themeSet === 'dark') === state.dark)));
    $$('[data-go]').forEach((b) => { if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(b.dataset.go === state.go)); });
    $$('.mock').forEach((m) => m.classList.toggle('dark', state.dark));
    $$('[data-kh]').forEach((k) => { k.dataset.go = state.go; });
    fit();
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) state.tab = b.dataset.tab;
    else if (b.dataset.view) state.view = b.dataset.view;
    else if (b.dataset.show) state.show = b.dataset.show;
    else if (b.dataset.themeSet) state.dark = b.dataset.themeSet === 'dark';
    else if (b.dataset.go) state.go = b.dataset.go;
    else return;
    render();
  });
  addEventListener('resize', render);
  render();
})();

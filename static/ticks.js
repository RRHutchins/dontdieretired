// Lists to tick off (RUNBOOK §6u, kind: list): a tick box per item, saved in this browser only (localStorage, key ddr-ticks:<list id>).
// Nothing is sent anywhere. Storage can be missing or throw (private modes, blocked storage): the boxes then stay off, and the page
// says nothing about saving. The hub page shows "n of N ticked" for lists this device has ticks on.
(() => {
  const KEY = id => 'ddr-ticks:' + id;
  const read = id => { try { const v = JSON.parse(localStorage.getItem(KEY(id)) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return null; } };
  const write = (id, arr) => { try { if (arr.length) localStorage.setItem(KEY(id), JSON.stringify(arr)); else localStorage.removeItem(KEY(id)); return true; } catch (e) { return false; } };
  let ok = false;
  try { const t = '__ddr_t'; localStorage.setItem(t, '1'); localStorage.removeItem(t); ok = true; } catch (e) { ok = false; }
  document.querySelectorAll('[data-tk]').forEach(root => {
    const id = root.dataset.tk, boxes = [...root.querySelectorAll('[data-tk-item]')];
    if (!ok || !boxes.length) return;
    const prog = root.querySelector('[data-tk-progress]'), clearWrap = root.querySelector('[data-tk-clear-wrap]');
    root.querySelector('[data-tk-store]').hidden = false;
    const have = new Set(read(id) || []);
    const show = () => {
      const n = boxes.filter(b => b.checked).length;
      prog.hidden = false; prog.textContent = `You have ticked ${n} of ${boxes.length}.`;
      clearWrap.hidden = n === 0;
    };
    boxes.forEach(b => {
      b.disabled = false; b.checked = have.has(b.dataset.tkItem);
      b.addEventListener('change', () => {
        if (!write(id, boxes.filter(x => x.checked).map(x => x.dataset.tkItem))) { prog.textContent = 'Your browser would not save that tick.'; return; }
        show();
      });
    });
    root.querySelector('[data-tk-clear]').addEventListener('click', () => {
      if (!window.confirm('Clear every tick on this list on this device?')) return;
      boxes.forEach(b => { b.checked = false; }); write(id, []); show();
    });
    show();
  });
  if (!ok) return;
  document.querySelectorAll('[data-tk-sum]').forEach(el => {
    const t = read(el.dataset.tkSum) || [];
    if (t.length) el.textContent = ` (you have ticked ${Math.min(t.length, +el.dataset.tkN)} of ${el.dataset.tkN} on this device)`;
  });
})();

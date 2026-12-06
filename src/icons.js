(() => {
  'use strict';
  const paths = {
    folder: '<path d="M3 7V5a1.5 1.5 0 0 1 1.5-1.5H9l2.4 3H20A1.5 1.5 0 0 1 21.5 8v10.5A1.5 1.5 0 0 1 20 20H4.5A1.5 1.5 0 0 1 3 18.5V7Z"/>',
    settings: '<path d="m10 3-.6 2.3-1.6.9-2.2-.7-2 3.4 1.7 1.6v2.9l-1.7 1.5 2 3.4 2.2-.6 1.6.9.6 2.4h4l.6-2.4 1.6-.9 2.2.6 2-3.4-1.7-1.5v-2.9l1.7-1.6-2-3.4-2.2.7-1.6-.9L14 3Z"/><circle cx="12" cy="12" r="3"/>',
    download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
    lock: '<rect x="5.5" y="10.5" width="13" height="10" rx="2"/><path d="M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5M12 14.5v2.2"/>',
    pen: '<path d="m5 15-1 5 5-1L20 8l-4-4L5 15ZM13.5 6.5l4 4M5 15l4 4"/>',
    frame: '<rect x="3" y="4" width="18" height="15" rx="2"/><circle cx="8.5" cy="9" r="1.3"/><path d="m4 16 4-3.5 3 2.5 4.5-5 5.5 5.5"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    sprout: '<path d="M12 21v-8M12 16C5 16 4 11 4 7c6 0 9 3 8 9ZM12 12c0-5 3-8 9-9 0 6-3 10-9 9Z"/>',
    wind: '<path d="M2.5 8h10a2.5 2.5 0 1 0-2.5-2.5M2.5 12h16a2.5 2.5 0 1 0-2.5-2.5M4.5 16h8a2.5 2.5 0 1 1-2.5 2.5"/>',
    book: '<path d="M3 5.5c3-1 6-.3 9 1.5 3-1.8 6-2.5 9-1.5v13c-3-1-6-.3-9 1.5-3-1.8-6-2.5-9-1.5ZM12 7v13"/>',
    walk: '<circle cx="14.5" cy="4.5" r="1.7"/><path d="m6 13 3-4 4-.5 2.5 4 3.5 1M12.5 9 10 15l4 2 1.5 4M10 15l-3.5 6"/>',
    clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 6.8v5.6l3.7 2.3"/>',
    note: '<path d="M4 4h16v12l-5 5H4ZM15 21v-5h5M8 8h8M8 12h6"/>',
    left: '<path d="m14.5 5.8-6.2 6.2 6.2 6.2"/>',
    right: '<path d="m9.5 5.8 6.2 6.2-6.2 6.2"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M7.5 3v4M16.5 3v4M4 10h16"/>',
    trash: '<path d="M4 6h16M9 6V3.5h6V6M6 6l1 14h10l1-14M10 10v6M14 10v6"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m4 12 5 5L20 6"/>'
  };
  function decorateIcons(root = document) {
    for (const slot of root.querySelectorAll('[data-icon]:empty')) {
      const shape = paths[slot.dataset.icon];
      if (!shape) continue;
      slot.setAttribute('aria-hidden', 'true');
      slot.innerHTML = '<svg viewBox="0 0 24 24" focusable="false" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + shape + '</svg>';
    }
  }
  window.decorateIcons = decorateIcons;
  decorateIcons();
})();

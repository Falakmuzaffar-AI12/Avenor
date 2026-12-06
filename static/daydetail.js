(function () {
  var grid = document.getElementById('week-grid');
  var label = document.getElementById('week-label');
  if (!grid || !label) return;

  var panel = document.createElement('div');
  panel.id = 'day-panel';
  panel.className = 'day-panel hidden';
  grid.parentNode.insertBefore(panel, grid.nextSibling);

  var selectedDate = null;

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function key(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function clock(iso) {
    return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function urgency(iso) {
    var h = (new Date(iso).getTime() - Date.now()) / 3600000;
    if (h < 0) return 'u-past';
    if (h <= 48) return 'u-red';
    if (h <= 168) return 'u-yellow';
    return 'u-green';
  }

  function cellDate(cell) {
    var cells = Array.prototype.slice.call(grid.querySelectorAll('.mg-cell'));
    var i = cells.indexOf(cell);
    var first = new Date('1 ' + label.textContent);
    if (i < 0 || isNaN(first)) return null;
    var offset = (first.getDay() + 6) % 7;
    return new Date(first.getFullYear(), first.getMonth(), 1 - offset + i);
  }

  function highlight() {
    var want = selectedDate ? key(selectedDate) : null;
    Array.prototype.forEach.call(grid.querySelectorAll('.mg-cell'), function (c) {
      var d = cellDate(c);
      c.classList.toggle('selected', !!(want && d && key(d) === want));
    });
  }

  function load(path) {
    return fetch(path).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; });
  }

  function render(scroll) {
    if (!selectedDate) return;
    var k = key(selectedDate);

    Promise.all([load('/api/events'), load('/api/tasks')]).then(function (res) {
      var events = (res[0].ok ? res[0].data : []).filter(function (e) {
        return key(new Date(e.start)) === k;
      }).sort(function (a, b) { return a.start.localeCompare(b.start); });

      var tasks = (res[1].ok ? res[1].data : []).filter(function (t) {
        return t.due && key(new Date(t.due)) === k;
      }).sort(function (a, b) { return a.due.localeCompare(b.due); });

      var title = selectedDate.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

      var html = '<div class="day-panel-head"><h4>' + esc(title) + '</h4>' +
        '<button id="day-close" class="icon-btn" aria-label="Close day details">&times;</button></div>';

      events.forEach(function (e) {
        html += '<div class="day-item ' + urgency(e.start) + '">' +
          '<div><div class="day-kind">Event</div>' +
          '<div class="day-title">' + esc(e.title) + '</div>' +
          '<div class="day-meta">' + clock(e.start) + ' to ' + clock(e.end) +
          (e.location ? ' &middot; ' + esc(e.location) : '') + '</div></div></div>';
      });

      tasks.forEach(function (t) {
        var done = t.status === 'done';
        html += '<div class="day-item ' + urgency(t.due) + (done ? ' done' : '') + '">' +
          '<div><div class="day-kind">Task due' + (done ? ' &middot; done' : '') + '</div>' +
          '<div class="day-title">' + esc(t.title) + '</div>' +
          '<div class="day-meta">By ' + clock(t.due) +
          (t.priority ? ' &middot; ' + esc(t.priority) + ' priority' : '') + '</div>' +
          (t.reasoning ? '<div class="day-meta">' + esc(t.reasoning) + '</div>' : '') +
          '</div></div>';
      });

      if (!events.length && !tasks.length) {
        html += '<p class="empty">Nothing scheduled. This day is free.</p>';
      }

      panel.innerHTML = html;
      panel.classList.remove('hidden');
      if (scroll) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  grid.addEventListener('click', function (e) {
    var cell = e.target.closest('.mg-cell');
    if (!cell) return;
    var d = cellDate(cell);
    if (!d) return;
    selectedDate = d;
    highlight();
    render(true);
  });

  panel.addEventListener('click', function (e) {
    if (!e.target.closest('#day-close')) return;
    selectedDate = null;
    panel.classList.add('hidden');
    highlight();
  });

  new MutationObserver(function () {
    if (selectedDate) { highlight(); render(false); }
  }).observe(grid, { childList: true });
})();
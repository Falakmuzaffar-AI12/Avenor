(function () {
  var $ = function (id) { return document.getElementById(id); };
  var history = [];
  var activity = [];
  var sending = false;
  var topTask = null;
  var reminderData = [];

  /* ---------- Helpers ---------- */

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function fmtText(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^\s*[*-]\s+/gm, '\u2022 ');
  }

  function fmtDate(iso) {
    if (!iso) return 'No date';
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function dayKey(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function greeting() {
    var h = new Date().getHours();
    if (h < 12) return 'Good morning!';
    if (h < 18) return 'Good afternoon!';
    return 'Good evening!';
  }

  function api(path, method, body) {
    var opts = { method: method || 'GET', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts)
      .then(function (r) { return r.json(); })
      .catch(function (e) { return { ok: false, error: String(e) }; });
  }

  function openChat() { if (window.setChat) window.setChat(true); }

  /* ---------- Activity log ---------- */

  function logActivity(text) {
    activity.unshift({ time: new Date(), text: text });
    if (activity.length > 8) activity.pop();
    var box = $('activity-log');
    box.innerHTML = activity.map(function (a) {
      var t = a.time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      return '<li class="activity-item"><strong>' + t + '</strong> &middot; ' + esc(a.text) + '</li>';
    }).join('');
  }

  /* ---------- Render: briefing ---------- */

  function renderBriefing(b) {
    $('briefing-greeting').textContent = greeting();
    $('stat-priority').textContent = b.priority_task_count;
    $('stat-meetings').textContent = b.upcoming_meeting_count;
    $('stat-conflicts').textContent = b.conflict_count;

    $('urgent-list').innerHTML = b.urgent.length
      ? b.urgent.map(function (t) {
          return '<li>' + esc(t.title) + ' <span class="task-meta">&middot; ' + esc(fmtDate(t.due)) + '</span></li>';
        }).join('')
      : '<li class="empty">Nothing urgent.</li>';

    $('upcoming-list').innerHTML = b.upcoming.length
      ? b.upcoming.map(function (e) {
          return '<li>' + esc(e.title) + ' <span class="task-meta">&middot; ' + esc(fmtDate(e.start)) + '</span></li>';
        }).join('')
      : '<li class="empty">No upcoming events.</li>';

    var banner = $('conflict-banner');
    if (b.conflicts.length) {
      var c = b.conflicts[0];
      banner.textContent = 'Conflict: "' + c.event_a.title + '" overlaps with "' + c.event_b.title + '" on ' + fmtDate(c.event_a.start) + '.';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    var msg;
    if (b.conflict_count > 0) {
      msg = 'You have ' + b.priority_task_count + ' priority task' + (b.priority_task_count === 1 ? '' : 's') +
        ' and ' + b.conflict_count + ' scheduling conflict' + (b.conflict_count === 1 ? '' : 's') +
        '. I can prepare a plan that works around them. Want me to review it with you?';
    } else if (b.priority_task_count > 0) {
      msg = 'You have ' + b.priority_task_count + ' priority task' + (b.priority_task_count === 1 ? '' : 's') +
        ' and no conflicts. Want me to plan time for them?';
    } else {
      msg = 'Your schedule looks clear. Tell me what is coming up and I will plan it.';
    }
    $('avenor-message').textContent = msg;
  }

  /* ---------- Render: priority card ---------- */

  function renderPriority(tasks) {
    var rank = { high: 0, medium: 1, low: 2 };
    var pending = tasks.filter(function (t) { return t.status !== 'done'; });
    pending.sort(function (a, b) {
      var ra = rank[a.priority] === undefined ? 3 : rank[a.priority];
      var rb = rank[b.priority] === undefined ? 3 : rank[b.priority];
      if (ra !== rb) return ra - rb;
      return (a.due || '9999').localeCompare(b.due || '9999');
    });

    topTask = pending.length ? pending[0] : null;

    if (topTask) {
      $('priority-title').textContent = topTask.title;
      $('priority-reason').textContent = topTask.reasoning || ('Due ' + fmtDate(topTask.due) + '.');
    } else {
      $('priority-title').textContent = 'Nothing urgent right now';
      $('priority-reason').textContent = 'Ask Avenor to rank your tasks and the top one will appear here, with the reason.';
    }
  }

  /* ---------- Render: tasks ---------- */

  function renderTasks(tasks) {
    var list = $('task-list');
    if (!tasks.length) {
      list.innerHTML = '<li class="empty">No tasks yet. Add one below or tell Avenor.</li>';
      return;
    }
    list.innerHTML = tasks.map(function (t) {
      var done = t.status === 'done';
      var meta = 'Due ' + fmtDate(t.due) + (t.est_hours ? ' \u00b7 about ' + t.est_hours + 'h' : '');
      return '<li class="task-item' + (done ? ' done' : '') + '">' +
        '<input type="checkbox" class="task-check" data-id="' + t.id + '"' + (done ? ' checked' : '') + '>' +
        '<div><div class="task-title">' + esc(t.title) + '</div>' +
        '<div class="task-meta">' + esc(meta) + '</div>' +
        (t.reasoning ? '<div class="task-reason">' + esc(t.reasoning) + '</div>' : '') + '</div>' +
        (t.priority ? '<span class="badge ' + esc(t.priority) + '">' + esc(t.priority) + '</span>' : '<span></span>') +
        '<button class="task-delete" data-id="' + t.id + '" aria-label="Delete task">&times;</button>' +
        '</li>';
    }).join('');
  }

  /* ---------- Render: month calendar ---------- */

  function urgencyClass(iso) {
    var hours = (new Date(iso).getTime() - Date.now()) / 3600000;
    if (hours < 0) return 'u-past';
    if (hours <= 48) return 'u-red';
    if (hours <= 168) return 'u-yellow';
    return 'u-green';
  }

  var now0 = new Date();
  var viewMonth = new Date(now0.getFullYear(), now0.getMonth(), 1);
  var calEvents = [];
  var calConflicts = [];

  function drawMonth() {
    var y = viewMonth.getFullYear();
    var m = viewMonth.getMonth();

    $('week-label').textContent = viewMonth.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

    var clash = {};
    calConflicts.forEach(function (c) { clash[c.event_a.id] = true; clash[c.event_b.id] = true; });

    var byDay = {};
    calEvents.forEach(function (e) {
      var k = dayKey(new Date(e.start));
      (byDay[k] = byDay[k] || []).push(e);
    });
    Object.keys(byDay).forEach(function (k) {
      byDay[k].sort(function (a, b) { return a.start.localeCompare(b.start); });
    });

    var offset = (new Date(y, m, 1).getDay() + 6) % 7;
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;
    var todayKey = dayKey(new Date());
    var monthCount = 0;

    var head = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (n) {
      return '<div class="mg-dow">' + n + '</div>';
    }).join('');

    var cells = '';
    for (var i = 0; i < totalCells; i++) {
      var d = new Date(y, m, 1 - offset + i);
      var key = dayKey(d);
      var inMonth = d.getMonth() === m;
      var list = byDay[key] || [];
      if (inMonth) monthCount += list.length;

      var chips = list.slice(0, 2).map(function (e) {
        var cls = urgencyClass(e.start) + (clash[e.id] ? ' conflict' : '');
        var label = fmtTime(e.start) + ' ' + e.title;
        return '<div class="mg-chip ' + cls + '" title="' + esc(e.title + ' | ' + fmtTime(e.start) + ' - ' + fmtTime(e.end)) + '">' + esc(label) + '</div>';
      }).join('');

      if (list.length > 2) chips += '<div class="mg-more">+' + (list.length - 2) + ' more</div>';

      cells += '<div class="mg-cell' + (inMonth ? '' : ' other') + (key === todayKey ? ' today' : '') + '">' +
        '<span class="mg-num">' + d.getDate() + '</span>' + chips + '</div>';
    }

    var legend =
      '<div class="mg-legend">' +
      '<span><i class="l-red"></i>Within 2 days</span>' +
      '<span><i class="l-yellow"></i>This week</span>' +
      '<span><i class="l-green"></i>Later, you are safe</span>' +
      '</div>';

    $('week-grid').innerHTML =
      '<div class="mg-inner">' +
      '<div class="mg-head">' + head + '</div>' +
      '<div class="mg-body">' + cells + '</div>' +
      '</div>' + legend +
      (monthCount === 0 ? '<p class="empty" style="padding:0 12px 12px">No events this month.</p>' : '');
  }

  function renderEvents(events, conflicts) {
    calEvents = events || [];
    calConflicts = conflicts || [];
    drawMonth();
  }

  $('week-prev').onclick = function () {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
    drawMonth();
  };
  $('week-next').onclick = function () {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1);
    drawMonth();
  };
  $('week-today').onclick = function () {
    var t = new Date();
    viewMonth = new Date(t.getFullYear(), t.getMonth(), 1);
    drawMonth();
  };

  /* ---------- Reminders ---------- */

  function dayWord(d) {
    var t = new Date();
    var tom = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
    if (dayKey(d) === dayKey(t)) return 'today';
    if (dayKey(d) === dayKey(tom)) return 'tomorrow';
    return 'on ' + d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
  }

  function buildReminders(tasks, events, conflicts) {
    var out = [];
    var now = Date.now();

    tasks.forEach(function (t) {
      if (t.status === 'done' || !t.due) return;
      var d = new Date(t.due);
      var hours = (d.getTime() - now) / 3600000;
      if (hours > 168) return;
      var verb = hours < 0 ? 'was due' : 'is due';
      out.push({
        text: '"' + t.title + '" ' + verb + ' ' + dayWord(d) + ' at ' + fmtTime(t.due) + ' and is still not done.',
        level: hours <= 48 ? 'r-red' : 'r-yellow',
        sort: hours,
        prompt: 'Help me get "' + t.title + '" done. Check my calendar and propose a time slot for it.'
      });
    });

    events.forEach(function (e) {
      var hours = (new Date(e.start).getTime() - now) / 3600000;
      if (hours < 0 || hours > 24) return;
      out.push({
        text: 'You have "' + e.title + '" ' + dayWord(new Date(e.start)) + ' at ' + fmtTime(e.start) + '.',
        level: hours <= 3 ? 'r-yellow' : '',
        sort: hours + 1000,
        prompt: 'Help me prepare for "' + e.title + '".'
      });
    });

    conflicts.forEach(function (c) {
      out.push({
        text: 'Heads up: "' + c.event_a.title + '" overlaps with "' + c.event_b.title + '" ' + dayWord(new Date(c.event_a.start)) + '.',
        level: 'r-red',
        sort: -1,
        prompt: 'I have a conflict between "' + c.event_a.title + '" and "' + c.event_b.title + '". Suggest a fix.'
      });
    });

    out.sort(function (a, b) { return a.sort - b.sort; });
    return out.slice(0, 6);
  }

  function renderReminders() {
    var list = $('reminder-list');
    if (!reminderData.length) {
      list.innerHTML = '<li class="empty">No reminders right now. You are all caught up.</li>';
      return;
    }
    list.innerHTML = reminderData.map(function (r, i) {
      return '<li class="reminder-item ' + r.level + '">' +
        '<span class="dot"></span>' +
        '<div class="reminder-text">' + esc(r.text) + '</div>' +
        '<button class="reminder-ask" data-i="' + i + '">Help me</button></li>';
    }).join('');
  }

  /* ---------- Sidebar badges ---------- */

  function setBadge(href, count, alert) {
    var link = document.querySelector('.nav-link[href="' + href + '"]');
    if (!link) return;
    var b = link.querySelector('.nav-badge');
    if (!count) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('span');
      b.className = 'nav-badge';
      link.appendChild(b);
    }
    b.textContent = count;
    b.classList.toggle('alert', !!alert);
  }

  function updateBadges(tasks, events) {
    var openTasks = tasks.filter(function (t) { return t.status !== 'done'; });
    var hasHigh = openTasks.some(function (t) { return t.priority === 'high'; });
    var nextWeek = events.filter(function (e) {
      var h = (new Date(e.start).getTime() - Date.now()) / 3600000;
      return h >= 0 && h <= 168;
    });
    setBadge('#tasks', openTasks.length, hasHigh);
    setBadge('#calendar', nextWeek.length, false);
  }

  /* ---------- Load everything ---------- */

  function loadAll() {
    return Promise.all([
      api('/api/briefing'),
      api('/api/tasks'),
      api('/api/events'),
      api('/api/conflicts')
    ]).then(function (r) {
      var tasks = r[1].ok ? r[1].data : [];
      var events = r[2].ok ? r[2].data : [];
      var conflicts = r[3].ok ? r[3].data : [];

      if (r[0].ok) renderBriefing(r[0].data);
      if (r[1].ok) { renderTasks(tasks); renderPriority(tasks); }
      if (r[2].ok) renderEvents(events, conflicts);

      updateBadges(tasks, events);

      reminderData = buildReminders(tasks, events, conflicts);
      renderReminders();
    });
  }

  /* ---------- Chat ---------- */

  function addMsg(role, html, extraClass) {
    var el = document.createElement('div');
    el.className = 'msg ' + role + (extraClass ? ' ' + extraClass : '');
    el.innerHTML = html;
    var box = $('chat-messages');
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
    return el;
  }

  function addApproval(a) {
    var card = document.createElement('div');
    card.className = 'approval-card';
    card.innerHTML =
      '<div class="approval-label">Needs your approval</div>' +
      '<div>' + esc(a.summary) + '</div>' +
      '<div class="approval-actions">' +
      '<button class="btn approve">Approve</button>' +
      '<button class="btn reject">Reject</button></div>';

    var box = $('chat-messages');
    box.appendChild(card);
    box.scrollTop = box.scrollHeight;

    var actions = card.querySelector('.approval-actions');

    card.querySelector('.approve').onclick = function () {
      actions.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
      api('/api/approve/' + a.id, 'POST').then(function (res) {
        if (res.ok) {
          card.classList.add('resolved');
          actions.innerHTML = '<strong>Done:</strong> ' + esc((res.data && res.data.message) || 'Approved.');
          logActivity('Approved: ' + a.summary.slice(0, 80));
          loadAll();
        } else {
          actions.innerHTML = 'Could not complete this: ' + esc(res.error || 'unknown error');
        }
      });
    };

    card.querySelector('.reject').onclick = function () {
      api('/api/reject/' + a.id, 'POST').then(function () {
        card.classList.add('resolved');
        actions.innerHTML = 'Rejected. Nothing was changed.';
        logActivity('Rejected a proposal');
      });
    };
  }

  function sendMessage(text) {
    text = (text || '').trim();
    if (!text || sending) return;
    sending = true;
    openChat();

    addMsg('user', esc(text));
    var thinking = addMsg('avenor', 'Avenor is thinking...', 'thinking');
    $('chat-send').disabled = true;

    api('/api/chat', 'POST', { message: text, history: history.slice(-10) }).then(function (res) {
      thinking.remove();
      sending = false;
      $('chat-send').disabled = false;

      if (!res.ok) {
        addMsg('avenor', esc(res.error || 'Something went wrong. Please try again.'));
        return;
      }

      history.push({ role: 'user', text: text });
      history.push({ role: 'assistant', text: res.reply });

      addMsg('avenor', fmtText(res.reply));
      (res.approvals || []).forEach(addApproval);

      loadAll();
    });
  }

  /* ---------- Wiring ---------- */

  $('chat-send').onclick = function () {
    var input = $('chat-input');
    var v = input.value;
    input.value = '';
    sendMessage(v);
  };

  $('chat-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('chat-send').click();
  });

  document.querySelectorAll('.chip').forEach(function (chip) {
    chip.onclick = function () { sendMessage(chip.getAttribute('data-prompt')); };
  });

  $('review-plan').onclick = function () { sendMessage('Organise my week'); };

  $('priority-ask').onclick = function () {
    if (topTask) {
      sendMessage('Why is "' + topTask.title + '" my top priority? Explain briefly.');
    } else {
      sendMessage('Rank my tasks by priority and explain why.');
    }
  };

  $('reprioritise').onclick = function () {
    sendMessage('Re-prioritise all my pending tasks. Save the priorities with a short reason for each.');
  };

  $('add-task-btn').onclick = function () {
    var title = $('new-task-title').value.trim();
    if (!title) { $('new-task-title').focus(); return; }
    var hours = parseFloat($('new-task-hours').value);
    api('/api/tasks', 'POST', {
      title: title,
      due: $('new-task-due').value || null,
      est_hours: isNaN(hours) ? null : hours
    }).then(function (res) {
      if (res.ok) {
        $('new-task-title').value = '';
        $('new-task-due').value = '';
        $('new-task-hours').value = '';
        logActivity('Added task: ' + title);
        loadAll();
      }
    });
  };

  $('task-list').addEventListener('change', function (e) {
    if (!e.target.classList.contains('task-check')) return;
    var checked = e.target.checked;
    api('/api/tasks/' + e.target.getAttribute('data-id'), 'PUT', { status: checked ? 'done' : 'pending' })
      .then(function () {
        logActivity(checked ? 'Completed a task' : 'Reopened a task');
        loadAll();
      });
  });

  $('task-list').addEventListener('click', function (e) {
    var btn = e.target.closest('.task-delete');
    if (!btn) return;
    if (!confirm('Delete this task?')) return;
    api('/api/tasks/' + btn.getAttribute('data-id'), 'DELETE').then(function () {
      logActivity('Deleted a task');
      loadAll();
    });
  });

  $('reminder-list').addEventListener('click', function (e) {
    var btn = e.target.closest('.reminder-ask');
    if (!btn) return;
    var r = reminderData[parseInt(btn.getAttribute('data-i'), 10)];
    if (r) sendMessage(r.prompt);
  });

  $('read-reminders').onclick = function () {
    if (!('speechSynthesis' in window)) {
      alert('Your browser does not support reading aloud.');
      return;
    }
    window.speechSynthesis.cancel();
    var text = reminderData.length
      ? 'Hello, this is Avenor. ' + reminderData.map(function (r) { return r.text.replace(/"/g, ''); }).join(' ')
      : 'Hello, this is Avenor. You have no reminders right now. You are all caught up.';
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  };

  $('reset-demo').onclick = function () {
    if (!confirm('Reset all data and start clean?')) return;
    api('/api/reset', 'POST').then(function () {
      history = [];
      activity = [];
      $('chat-messages').innerHTML = '<div class="msg avenor">All clear. What shall we plan?</div>';
      $('activity-log').innerHTML = '<li class="empty">No actions yet.</li>';
      loadAll();
    });
  };

  document.querySelectorAll('.nav-link').forEach(function (link) {
    link.addEventListener('click', function () {
      document.querySelectorAll('.nav-link').forEach(function (l) { l.classList.remove('active'); });
      link.classList.add('active');
    });
  });

  loadAll();
})();

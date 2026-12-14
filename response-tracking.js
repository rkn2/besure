// Faculty response tracking for AE Research Scholars cohort pages.
// Reads/writes faculty interest via a Google Apps Script web app.
// The only per-page requirement is: <script src="../../response-tracking.js"></script>

(function () {
  var SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxl3x4KWmjHufkroWiXieWjBcACjWxSguj9EjonvpSxPDfVUYhfg88uhnVjRMhXuAJx/exec';
  var WORKER_URL = 'https://besure-api.billowing-sky-6472.workers.dev';
  var API_KEY = 'U50J4N2YOVeJ1-LaOvlrt9hkQMNJEqet';
  var TURNSTILE_SITE_KEY = '0x4AAAAAAEnLNyAp9kZ_IIzO';

  // Inject Turnstile script and widget. The widget (Managed mode) stays hidden unless
  // Cloudflare needs the visitor to click — e.g. Safari with fingerprinting protection.
  var tsScript = document.createElement('script');
  tsScript.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  tsScript.async = true;
  document.head.appendChild(tsScript);

  var tsContainer = document.createElement('div');
  tsContainer.id = 'turnstile-container';
  tsContainer.style.cssText = 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:1000;';
  document.body.appendChild(tsContainer);

  // Diagnostics: log each Turnstile/submit stage so a stuck "Submitting..." can be traced.
  // Long enough for a visitor to notice and click the checkbox when one is shown.
  var TOKEN_TIMEOUT_MS = 90000;
  var FETCH_TIMEOUT_MS = 60000;
  var lastTurnstileError = '';
  var onTurnstileInteractive = null;
  function rtLog(msg) { console.log('[AERS ' + new Date().toISOString() + '] ' + msg); }

  var turnstileWidgetId = null;
  var turnstileReady = new Promise(function (resolve, reject) {
    tsScript.onerror = function () {
      lastTurnstileError = 'Turnstile script failed to load (blocked by browser/extension/network?)';
      rtLog(lastTurnstileError);
      reject(new Error(lastTurnstileError));
    };
    tsScript.onload = function () {
      rtLog('Turnstile script loaded');
      try {
        turnstileWidgetId = turnstile.render('#turnstile-container', {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: 'interaction-only',
          'before-interactive-callback': function () {
            rtLog('Turnstile needs a click; showing checkbox');
            if (onTurnstileInteractive) onTurnstileInteractive();
          },
          'after-interactive-callback': function () { rtLog('Turnstile checkbox completed'); },
          callback: function () { rtLog('Turnstile token issued'); resolve(); },
          'error-callback': function (code) {
            lastTurnstileError = 'Turnstile error ' + code;
            rtLog(lastTurnstileError);
          },
          'expired-callback': function () { rtLog('Turnstile token expired'); },
          'timeout-callback': function () {
            lastTurnstileError = 'Turnstile challenge timed out';
            rtLog(lastTurnstileError);
          },
        });
      } catch (err) {
        lastTurnstileError = 'Turnstile render threw: ' + err.message;
        rtLog(lastTurnstileError);
        reject(new Error(lastTurnstileError));
      }
    };
  });

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () {
        reject(new Error(label + ' did not finish after ' + (ms / 1000) + 's' +
          (lastTurnstileError ? ' (' + lastTurnstileError + ')' : '')));
      }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); },
                   function (e) { clearTimeout(t); reject(e); });
    });
  }

  function getTurnstileToken() {
    var check = null;
    var p = turnstileReady.then(function () {
      var token = turnstile.getResponse(turnstileWidgetId);
      if (token) return token;
      rtLog('No current token; resetting widget');
      turnstile.reset(turnstileWidgetId);
      return new Promise(function (resolve) {
        check = setInterval(function () {
          var t = turnstile.getResponse(turnstileWidgetId);
          if (t) { clearInterval(check); resolve(t); }
        }, 100);
      });
    });
    return withTimeout(p, TOKEN_TIMEOUT_MS, 'Security check').catch(function (err) {
      if (check) clearInterval(check);
      throw err;
    });
  }

  function resetTurnstile() {
    if (turnstileWidgetId !== null) turnstile.reset(turnstileWidgetId);
  }

  var ADMIN_EMAIL = 'rjn5308@psu.edu';
  var FINANCE_EMAIL = 'ldw5@psu.edu';

  var FACULTY_EMAILS = {
    'Nathan Brown': 'ncb5048@psu.edu',
    'Rebecca Napolitano': ADMIN_EMAIL,
    'Tyler Hull': 'thull@psu.edu',
    'Botong Zheng': 'bbz5226@psu.edu',
    'Mariantonieta Gutierrez Soto': 'mvg5899@psu.edu',
    'Yuqing Hu': 'yfh5204@psu.edu',
    'Greg Pavlak': 'gxp93@psu.edu',
    'Wangda Zuo': 'wangda.zuo@psu.edu',
    'Jin Wen': 'jvw6499@psu.edu',
    'Donghyun Rim': 'dxr51@psu.edu',
    'Julian Wang': 'jqw5965@psu.edu',
    'Dorukalp Durmus': 'alp@psu.edu',
    'Moses Ling': 'mdl5@psu.edu',
    'John Messner': 'jim101@psu.edu',
    'Rob Leicht': 'rml167@psu.edu',
    'Juan Pablo Gevaudan': 'j.p.gevaudan@psu.edu'
  };
  var FACULTY = Object.keys(FACULTY_EMAILS);

  var STATUSES = [
    { value: 'Interested', label: 'Interested' },
    { value: 'Emailed', label: 'Send introduction email to student' },
    { value: 'Accepted', label: 'Accept — send payroll to finance' },
    { value: 'Not interested', label: 'Not interested' }
  ];

  var pageSlug = location.pathname.split('/').filter(Boolean).pop() || '';

  // Funding periods come from TODAY's date, not the cohort page, so a semester that is
  // already under way can't be picked. The faculty member always pays the first part from
  // their own IO and the AE department match covers the second part (Becca, 2026-12-14,
  // after two December acceptances put money on Fall 26 and reused a match).
  // Cutoffs (month is 1-12), set by Becca 2026-12-14: a full academic year can be started
  // through Oct 15, a spring-only appointment through Mar 15, and summer through May 31.
  var FALL_START_CUTOFF = { month: 10, day: 15 };
  var SPRING_START_CUTOFF = { month: 3, day: 15 };
  var SUMMER_START_CUTOFF = { month: 5, day: 31 };

  function onOrBefore(d, c) {
    var m = d.getMonth() + 1;
    return m < c.month || (m === c.month && d.getDate() <= c.day);
  }

  // Each option: value (sent as periodType), text (dropdown), label1 (faculty IO), label2 (dept match)
  function getPeriodOptions(today) {
    var y = today.getFullYear() % 100;
    var opts = [];
    var m = today.getMonth() + 1;
    if (m >= 3 && onOrBefore(today, FALL_START_CUTOFF)) {
      opts.push({ value: 'Academic Year', text: 'Academic year (Fall ' + y + ' + Spring ' + (y + 1) + ')',
                  label1: 'Fall ' + y, label2: 'Spring ' + (y + 1) });
    }
    if (m >= 10) {
      opts.push({ value: 'Spring', text: 'Spring ' + (y + 1) + ' only (split in halves)',
                  label1: 'Spring ' + (y + 1) + ' 1st Half', label2: 'Spring ' + (y + 1) + ' 2nd Half' });
    } else if (onOrBefore(today, SPRING_START_CUTOFF)) {
      opts.push({ value: 'Spring', text: 'Spring ' + y + ' only (split in halves)',
                  label1: 'Spring ' + y + ' 1st Half', label2: 'Spring ' + y + ' 2nd Half' });
    }
    if (m <= 5 && onOrBefore(today, SUMMER_START_CUTOFF)) {
      opts.push({ value: 'Summer', text: 'Summer ' + y + ' (1st Half + 2nd Half)',
                  label1: 'Summer ' + y + ' 1st Half', label2: 'Summer ' + y + ' 2nd Half' });
    }
    return opts;
  }

  var PERIOD_OPTIONS = getPeriodOptions(new Date());
  function findPeriod(value) {
    for (var i = 0; i < PERIOD_OPTIONS.length; i++) if (PERIOD_OPTIONS[i].value === value) return PERIOD_OPTIONS[i];
    return null;
  }

  if (!pageSlug || SCRIPT_URL === 'YOUR_APPS_SCRIPT_URL') {
    showUnavailable();
    return;
  }

  var cards = document.querySelectorAll('.student-card');
  if (!cards.length) return;

  var students = [];
  cards.forEach(function (card) {
    var h3 = card.querySelector('h3');
    var name = h3 ? h3.childNodes[0].textContent : '';
    var meta = (card.querySelector('.meta') || {}).textContent || '';
    var email = meta.split('·')[0].trim();
    students.push({ card: card, name: name.trim(), email: email });
    renderForm(card, name.trim(), email);
  });

  loadResponses();

  function loadResponses() {
    var url = SCRIPT_URL + '?key=' + encodeURIComponent(API_KEY) + '&page=' + encodeURIComponent(pageSlug);
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var byStudent = {};
        data.forEach(function (row) {
          var key = row['Student Email'];
          if (!byStudent[key]) byStudent[key] = [];
          byStudent[key].push(row);
        });
        students.forEach(function (s) {
          renderResponses(s.card, byStudent[s.email] || []);
        });
      })
      .catch(function () {
        students.forEach(function (s) {
          var el = s.card.querySelector('.response-display');
          if (el) el.innerHTML = '<p class="response-unavailable">Could not load faculty responses.</p>';
        });
      });
  }

  function renderResponses(card, responses) {
    var container = card.querySelector('.response-display');
    if (!container) return;
    container.innerHTML = '';

    if (!responses.length) {
      container.innerHTML = '<p class="response-none">No faculty responses yet.</p>';
      return;
    }

    var list = document.createElement('div');
    list.className = 'response-list';
    var visibleResponses = responses.filter(function (r) {
      return (r['Status'] || '').toLowerCase() !== 'not interested';
    });
    if (!visibleResponses.length) {
      container.innerHTML = '<p class="response-none">No faculty responses yet.</p>';
      return;
    }
    visibleResponses.forEach(function (r) {
      var item = document.createElement('div');
      item.className = 'response-item';
      var statusClass = 'response-status--default';
      var s = (r['Status'] || '').toLowerCase();
      if (s === 'accepted') statusClass = 'response-status--confirmed';
      else if (s === 'emailed') statusClass = 'response-status--offered';
      else if (s === 'interested') statusClass = 'response-status--interested';
      item.innerHTML =
        '<span class="response-faculty">' + escapeHtml(r['Faculty Name']) + '</span>' +
        '<span class="response-status ' + statusClass + '">' + escapeHtml(r['Status']) + '</span>';
      list.appendChild(item);
    });
    container.appendChild(list);
  }

  function renderForm(card, studentName, studentEmail) {
    var wrapper = document.createElement('div');
    wrapper.className = 'response-section';

    var display = document.createElement('div');
    display.className = 'response-display';
    display.innerHTML = '<p class="response-none" style="color:var(--text-secondary);font-size:0.85rem;">Loading...</p>';

    var form = document.createElement('form');
    form.className = 'response-form';
    form.innerHTML =
      '<label class="response-form-label">Indicate your interest:</label>' +
      '<div class="response-form-row">' +
        '<select class="response-select" name="faculty" required>' +
          '<option value="">Your name</option>' +
          FACULTY.map(function (f) { return '<option value="' + escapeHtml(f) + '">' + escapeHtml(f) + '</option>'; }).join('') +
        '</select>' +
        '<select class="response-select" name="status" required>' +
          '<option value="">Status</option>' +
          STATUSES.map(function (s) { return '<option value="' + escapeHtml(s.value) + '">' + escapeHtml(s.label) + '</option>'; }).join('') +
        '</select>' +
        '<button type="submit" class="btn btn-primary response-submit">Submit</button>' +
      '</div>' +
      '<div class="funding-fields" style="display:none;">' +
        '<label class="response-form-label" style="margin-top:0.6rem;">Funding information:</label>' +
        '<p style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:0.4rem;">The department match is only available for students majoring (or intending to major) in Architectural Engineering.</p>' +
        '<div class="response-form-row" style="margin-bottom:0.4rem;">' +
          '<select class="response-select" name="periodType">' +
            (PERIOD_OPTIONS.length
              ? PERIOD_OPTIONS.map(function (p) { return '<option value="' + escapeHtml(p.value) + '">' + escapeHtml(p.text) + '</option>'; }).join('')
              : '<option value="">No start term is open right now, email Becca</option>') +
          '</select>' +
        '</div>' +
        '<p style="font-size:0.75rem;color:var(--text-secondary);margin:0 0 0.3rem;">You fund the first part from your own IO and the AE department match covers the second part. The match is one part per student per year.</p>' +
        '<div class="response-form-row" id="pi-fund-row">' +
          '<input type="text" class="response-select" name="piFund" placeholder="Your IO number">' +
        '</div>' +
        '<p class="dept-match-note" style="font-size:0.8rem;margin:0.2rem 0 0;"></p>' +
        '<p style="font-size:0.75rem;color:var(--text-secondary);margin-top:0.3rem;">Don\'t know your IO number? Check SIMBA or contact Latrisha Hough (ldw5@psu.edu).</p>' +
      '</div>' +
      '<div class="response-msg"></div>';

    var statusSelect = form.querySelector('[name="status"]');
    var fundingFields = form.querySelector('.funding-fields');
    var periodSelect = form.querySelector('[name="periodType"]');
    var piFundInput = form.querySelector('[name="piFund"]');
    var deptMatchNote = form.querySelector('.dept-match-note');

    statusSelect.addEventListener('change', function () {
      if (statusSelect.value === 'Accepted') {
        fundingFields.style.display = '';
        updateFundLabels();
      } else {
        fundingFields.style.display = 'none';
      }
    });

    periodSelect.addEventListener('change', updateFundLabels);

    function updateFundLabels() {
      var p = findPeriod(periodSelect.value);
      if (!p) { deptMatchNote.textContent = ''; return; }
      piFundInput.placeholder = p.label1 + ' — your IO number';
      deptMatchNote.textContent = p.label2 + ' — AE department match';
    }

    function getFundValues() {
      var p = findPeriod(periodSelect.value);
      return { label1: p.label1, fund1: piFundInput.value.trim(), label2: p.label2, fund2: 'Dept match' };
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var faculty = form.querySelector('[name="faculty"]').value;
      var status = statusSelect.value;
      if (!faculty || !status) return;

      if (status === 'Emailed') {
        if (!confirm('This will send an introduction email to ' + studentName + ' connecting them with ' + faculty + '. Continue?')) return;
      }
      if (status === 'Accepted') {
        var errMsg = form.querySelector('.response-msg');
        var period = findPeriod(periodSelect.value);
        var io = piFundInput.value.trim();
        if (!period) {
          errMsg.className = 'response-msg response-msg--err';
          errMsg.textContent = 'No start term is open right now. Please email Becca (' + ADMIN_EMAIL + ') to set this student up.';
          return;
        }
        if (!io || /match|tbd|dept/i.test(io)) {
          errMsg.className = 'response-msg response-msg--err';
          errMsg.textContent = 'Please enter your own IO number for ' + period.label1 + '. The department match covers ' + period.label2 + '.';
          return;
        }
        if (!confirm('This will send a payroll setup email to finance for ' + studentName + ' with ' + faculty +
            '.\n\n' + period.label1 + ': your IO ' + io + '\n' + period.label2 + ': AE department match\n\nContinue?')) return;
      }

      var btn = form.querySelector('.response-submit');
      var msg = form.querySelector('.response-msg');
      btn.disabled = true;
      btn.textContent = 'Submitting...';
      onTurnstileInteractive = function () {
        msg.className = 'response-msg';
        msg.textContent = 'Please complete the security check at the bottom of the screen.';
      };

      getTurnstileToken().then(function (tsToken) {
      var params;
      if (status === 'Accepted') {
        var funds = getFundValues();
        params = new URLSearchParams({
          action: 'acceptAndPlace',
          page: pageSlug,
          studentEmail: studentEmail,
          studentName: studentName,
          facultyName: faculty,
          periodType: periodSelect.value,
          label1: funds.label1,
          label2: funds.label2,
          fund1: funds.fund1,
          fund2: funds.fund2,
          'cf-turnstile-response': tsToken
        });
      } else {
        params = new URLSearchParams({
          action: 'submit',
          page: pageSlug,
          studentEmail: studentEmail,
          studentName: studentName,
          facultyName: faculty,
          status: status,
          'cf-turnstile-response': tsToken
        });
      }

      rtLog('Token acquired; sending ' + params.get('action') + ' to Worker');
      return withTimeout(fetch(WORKER_URL + '?' + params.toString()), FETCH_TIMEOUT_MS, 'Server request')
        .then(function (r) {
          rtLog('Worker responded HTTP ' + r.status);
          return r.text().then(function (body) {
            try { return JSON.parse(body); }
            catch (e) { throw new Error('Server returned non-JSON (HTTP ' + r.status + '): ' + body.slice(0, 200)); }
          });
        });
      })
      .then(function (result) { resetTurnstile(); return result; })
        .then(function (result) {
          if (result.success) {
            msg.className = 'response-msg response-msg--ok';
            if (status === 'Accepted') {
              msg.textContent = 'Saved. Payroll email will be sent to Latrisha shortly.';
            } else if (status === 'Emailed') {
              msg.textContent = 'Saved. Introduction email sent to the student.';
            } else {
              msg.textContent = 'Saved.';
            }
            var savedFaculty = form.querySelector('[name="faculty"]').value;
            form.reset();
            form.querySelector('[name="faculty"]').value = savedFaculty;
            fundingFields.style.display = 'none';
            loadResponses();
          } else {
            msg.className = 'response-msg response-msg--err';
            msg.textContent = result.error || 'Something went wrong.';
          }
        })
        .catch(function (err) {
          rtLog('Submit failed: ' + (err && err.message));
          console.error(err);
          resetTurnstile();
          msg.className = 'response-msg response-msg--err';
          msg.textContent = 'Submit failed: ' + ((err && err.message) || 'unknown error') +
            '. Check the sheet before retrying — it may have saved.';
        })
        .finally(function () {
          btn.disabled = false;
          btn.textContent = 'Submit';
        });
    });

    wrapper.appendChild(display);
    wrapper.appendChild(form);
    card.appendChild(wrapper);
  }

  function showUnavailable() {
    var cards = document.querySelectorAll('.student-card');
    cards.forEach(function (card) {
      var note = document.createElement('div');
      note.className = 'response-section';
      note.innerHTML = '<p class="response-unavailable">Faculty response tracking is not yet configured.</p>';
      card.appendChild(note);
    });
  }

  function buildCongratsMailto(studentName, studentEmail, facultyName) {
    var piEmail = FACULTY_EMAILS[facultyName] || '';
    var cc = [ADMIN_EMAIL, piEmail].filter(Boolean).join(',');
    var firstName = studentName.split(' ')[0];
    var subject = 'Welcome to the AE Research Scholars Program!';
    var body = 'Dear ' + firstName + ',\r\n\r\n' +
      'Welcome to the AE Research Scholars program! We are thrilled to have you join us!!\r\n\r\n' +
      'To help you get started and stay connected, we have added you to the official AE Research Scholars channel on Microsoft Teams. ' +
      'This channel is our primary hub for communication, where we post important information about graduate school fellowships, ' +
      'research scholarships, professional development events, and other opportunities relevant to your academic and research career!\r\n\r\n' +
      'A key component of the program is sharing your work with the broader community. To that end, all student researchers participate ' +
      'in a poster session at the end of each year (April) to present their progress and accomplishments. We will share more details via Teams about this.\r\n\r\n' +
      'The position pays $15/hour, and the average time commitment is about 5 hours per week, though some students work up to 10 hours. ' +
      'This is something you and your faculty mentor can decide together based on your project and schedule. ' +
      'Please note that you must wait until you are officially in the university system before starting any work. ' +
      'We need you to apply to the position so we can hire you on our end.\r\n\r\n' +
      'Please go to https://hr.psu.edu/careers and click on the Penn State Student box, then search by the following JOB/REQ number:\r\n\r\n' +
      'REQ_0000082850 — Part-Time AE Research Scholars\r\n\r\n' +
      'Once you apply, please let Latrisha know so she can finish the hiring process on our end.\r\n\r\n' +
      'In terms of research mentoring and meetings, your faculty mentor is your primary contact. Some students meet weekly, others monthly, ' +
      'and some prefer quick check-ins via Teams. Have a conversation with your mentor about what works best for both of you and your project. ' +
      'If you run into any issues with this, please reach back out to me, I\'m happy to help.\r\n\r\n' +
      'We are looking forward to seeing the great work you will do with your faculty mentor! Please don\'t hesitate to reach out if you have any questions.\r\n\r\n' +
      'Best regards,\r\nDoc Nap';
    return 'mailto:' + encodeURIComponent(studentEmail) +
      '?cc=' + encodeURIComponent(cc) +
      '&subject=' + encodeURIComponent(subject) +
      '&body=' + encodeURIComponent(body);
  }

  function escapeHtml(str) {
    var d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }
})();

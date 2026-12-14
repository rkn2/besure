// === Standalone Apps Script for psuaeresearchscholars@gmail.com ===
// Sends onboarding notification emails to Becca when faculty accept students.
//
// Setup:
//   1. Share the response tracking spreadsheet with psuaeresearchscholars@gmail.com (Editor)
//   2. Go to Triggers (clock icon) → Add Trigger:
//      Function: processPendingOnboarding, Time-driven, Minutes timer, Every 5 minutes

var SPREADSHEET_ID = '1BgrIr-u9Jwty0_1oRt-KzMbswWcci9gwJVy9Ae7X2Wc';
var RESPONSE_SHEET = 'Faculty Responses';
var PLACEMENT_SHEET = 'Placements';

var ADMIN_EMAIL = 'rjn5308@psu.edu';
var FINANCE_EMAIL = 'ldw5@psu.edu';
var ACCEPT_LABEL = 'aers-accept';

var FACULTY_EMAILS = {
  'Nathan Brown': 'ncb5048@psu.edu',
  'Rebecca Napolitano': 'rjn5308@psu.edu',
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

var FACULTY_ALIASES = {
  'doc nap': 'rebecca napolitano',
  'dr nap': 'rebecca napolitano',
  'dr. nap': 'rebecca napolitano',
  'becca napolitano': 'rebecca napolitano',
  'becca': 'rebecca napolitano'
};

function resolveFacultyName(name) {
  var key = name.toLowerCase().replace(/\.\s*/g, '. ').trim();
  return FACULTY_ALIASES[key] || key;
}

function sanitize(str) {
  return str.replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
}

function getSheet(name, headers) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
  }
  return sheet;
}

function processAcceptanceEmails() {
  var label = GmailApp.getUserLabelByName(ACCEPT_LABEL);
  if (!label) return;

  var threads = label.getThreads();
  if (!threads.length) return;

  var sheet = getSheet(RESPONSE_SHEET,
    ['Timestamp', 'Page Slug', 'Student Email', 'Student Name', 'Faculty Name', 'Status']);
  var data = sheet.getDataRange().getValues();

  threads.forEach(function(thread) {
    var messages = thread.getMessages();
    var latest = messages[messages.length - 1];

    function findMatch(text) {
      var lines = text.split(/\r?\n/);
      for (var li = 0; li < lines.length; li++) {
        var trimmed = lines[li].trim();
        if (!trimmed || /^[-=_>]/.test(trimmed) || /^(from|sent|to|cc|subject|date):/i.test(trimmed)) continue;
        var m = trimmed.match(/^(.+?)\s*\/\s*(.+)$/);
        if (m) return m;
      }
      return null;
    }

    var match = findMatch(latest.getPlainBody() || '');

    if (!match) {
      var html = latest.getBody() || '';
      var text = html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
      match = findMatch(text);
    }

    if (!match) {
      Logger.log('Could not parse. Plain body: ' + (latest.getPlainBody() || '').substring(0, 500));
      Logger.log('HTML body: ' + (latest.getBody() || '').substring(0, 500));
      latest.reply(
        'Could not parse names.\n' +
        'Type "Student Name / PI Name" on the first line when forwarding.');
      label.removeFromThread(thread);
      return;
    }

    var studentName = match[1].trim();
    var piName = match[2].trim();
    var studentNameLower = studentName.toLowerCase();
    var piNameLower = resolveFacultyName(piName);

    var foundRow = -1;
    var studentEmail = '';
    for (var i = 1; i < data.length; i++) {
      var rowStudent = (data[i][3] || '').toString().trim().toLowerCase();
      var rowFaculty = resolveFacultyName((data[i][4] || '').toString().trim());
      if (rowStudent === studentNameLower && rowFaculty === piNameLower) {
        foundRow = i;
        studentEmail = (data[i][2] || '').toString().trim();
        studentName = data[i][3].toString().trim();
        piName = data[i][4].toString().trim();
        break;
      }
    }

    if (foundRow === -1) {
      latest.reply(
        'No matching entry found for "' + studentName + '" with "' + piName + '".\n' +
        'A faculty member needs to submit interest through the website first.');
      label.removeFromThread(thread);
      return;
    }

    sheet.getRange(foundRow + 1, 1).setValue(new Date());
    sheet.getRange(foundRow + 1, 6).setValue('Accepted');

    var funding = lookupFunding(studentEmail, piName);
    createOnboardingDraft(studentName, studentEmail, piName, funding);
    label.removeFromThread(thread);
  });
}

function lookupFunding(studentEmail, facultyName) {
  var headers = ['Timestamp', 'Student Name', 'Student Email', 'Faculty Name', 'Period Type',
                 'Period 1 Label', 'Period 1 Fund', 'Period 2 Label', 'Period 2 Fund'];
  var sheet = getSheet(PLACEMENT_SHEET, headers);
  var data = sheet.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (data[i][2] === studentEmail && data[i][3] === facultyName) {
      return {
        label1: data[i][5] || '', fund1: data[i][6] || '',
        label2: data[i][7] || '', fund2: data[i][8] || ''
      };
    }
  }
  return { label1: '', fund1: '', label2: '', fund2: '' };
}

function createOnboardingDraft(studentName, studentEmail, piName, funding) {
  var piEmail = FACULTY_EMAILS[piName] || '';
  var fundLine1 = funding.fund1
    ? ('    •    Funding Source 1: ' + funding.label1 + ' on IO ' + funding.fund1)
    : ('    •    Funding Source 1: TBD');
  var fundLine2 = funding.fund2
    ? ('    •    Funding Source 2: ' + funding.label2 + ' on IO ' + funding.fund2)
    : ('    •    Funding Source 2: TBD');

  var subject = 'New AE Research Scholar Payroll Information';
  var body = 'Hi Latrisha, this email is to confirm the payroll details for our new student researcher:\n\n' +
    '    •    Student: ' + studentName + '\n' +
    '    •    Faculty Mentor/Supervisor: ' + piName + ' (They will be responsible for approving their hours).\n' +
    fundLine1 + '\n' +
    fundLine2 + '\n\n' +
    'Please let me know if you need any additional information to get them set up in the system!\n\n' +
    'Thanks,\nBecca';

  var htmlFund1 = funding.fund1
    ? ('<li>Funding Source 1: ' + funding.label1 + ' on IO <strong>' + funding.fund1 + '</strong></li>')
    : '<li>Funding Source 1: TBD</li>';
  var htmlFund2 = funding.fund2
    ? ('<li>Funding Source 2: ' + funding.label2 + ' on IO <strong>' + funding.fund2 + '</strong></li>')
    : '<li>Funding Source 2: TBD</li>';

  var htmlBody = '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#333">' +
    '<p>Hi Latrisha, this email is to confirm the payroll details for our new student researcher:</p>' +
    '<ul style="margin:8px 0 16px">' +
    '<li>Student: <strong>' + studentName + '</strong></li>' +
    '<li>Faculty Mentor/Supervisor: <strong>' + piName + '</strong> (They will be responsible for approving their hours).</li>' +
    htmlFund1 +
    htmlFund2 +
    '</ul>' +
    '<p>Please let me know if you need any additional information to get them set up in the system!</p>' +
    '<p>Thanks,<br>Becca</p>' +
    '</div>';

  var cc = [piEmail, studentEmail].filter(function(e) { return e; }).join(',');

  GmailApp.createDraft(FINANCE_EMAIL, subject, body, { cc: cc, htmlBody: htmlBody });
}

// ── Process pending introductions from website ───────────────────

function processPendingIntroductions() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName('Pending Introductions');
  if (!sheet) return;

  var data = sheet.getDataRange().getValues();
  if (data.length < 2) return;

  for (var i = 1; i < data.length; i++) {
    var sent = (data[i][4] || '').toString().trim();
    if (sent) continue;

    var studentName = sanitize((data[i][1] || '').toString());
    var studentEmail = (data[i][2] || '').toString().trim();
    var facultyName = sanitize((data[i][3] || '').toString());

    if (!studentName || !facultyName || !studentEmail) continue;

    var piEmail = FACULTY_EMAILS[facultyName] || '';
    var firstName = studentName.split(' ')[0];
    var subject = 'AE Research Scholars — Introduction to ' + facultyName;
    var body = 'Hi ' + firstName + ',\n\n' +
      'I am reaching out from the AE Research Scholars program to let you know that ' +
      facultyName + ' is interested in working with you as an undergraduate researcher.\n\n' +
      'Please reach out to them directly to discuss this further, either via email or in person. ' +
      'They are CC\'d on this email.\n\n' +
      'Let me know if you have any questions!\n\n' +
      'Best,\nBecca Napolitano\nAE Research Scholars Program';

    var htmlBody = '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#333">' +
      '<p>Hi ' + firstName + ',</p>' +
      '<p>I am reaching out from the AE Research Scholars program to let you know that <strong>' +
      facultyName + '</strong> is interested in working with you as an undergraduate researcher.</p>' +
      '<p>Please reach out to them directly to discuss this further, either via email or in person. They are CC\'d on this email.</p>' +
      '<p>Let me know if you have any questions!</p>' +
      '<p>Best,<br>Becca Napolitano<br>AE Research Scholars Program</p>' +
      '</div>';

    var cc = [ADMIN_EMAIL, piEmail].filter(Boolean).join(',');
    GmailApp.sendEmail(studentEmail, subject, body, { cc: cc, htmlBody: htmlBody });
    sheet.getRange(i + 1, 5).setValue(new Date().toISOString());
  }
}

// ── Process pending onboarding from website ────────────────────────

function processPendingOnboarding() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheet = ss.getSheetByName('Pending Onboarding');
  if (!sheet) return;

  var data = sheet.getDataRange().getValues();
  if (data.length < 2) return;

  for (var i = 1; i < data.length; i++) {
    var sent = (data[i][8] || '').toString().trim();
    if (sent) continue;

    var studentName = sanitize((data[i][1] || '').toString());
    var studentEmail = (data[i][2] || '').toString().trim();
    var facultyName = sanitize((data[i][3] || '').toString());
    var label1 = (data[i][4] || '').toString().trim();
    var fund1 = (data[i][5] || '').toString().trim();
    var label2 = (data[i][6] || '').toString().trim();
    var fund2 = (data[i][7] || '').toString().trim();
    var returning = (data[i][9] || '').toString().trim().toLowerCase() === 'yes';

    if (!studentName || !facultyName) continue;

    var piEmail = FACULTY_EMAILS[facultyName] || '';
    var fundLine1 = fund1
      ? ('    •    Funding Source 1: ' + label1 + ' on IO ' + fund1)
      : ('    •    Funding Source 1: TBD');
    var fundLine2 = fund2
      ? ('    •    Funding Source 2: ' + label2 + ' on IO ' + fund2)
      : ('    •    Funding Source 2: TBD');

    var forwardBody = 'Hi Latrisha, this email is to confirm the payroll details for our new student researcher:\n\n' +
      '    •    Student: ' + studentName + '\n' +
      '    •    Faculty Mentor/Supervisor: ' + facultyName + ' (They will be responsible for approving their hours).\n' +
      fundLine1 + '\n' +
      fundLine2 + '\n\n' +
      'Please let me know if you need any additional information to get them set up in the system!\n\n' +
      'Thanks,\nBecca';

    var htmlFundLine1 = fund1
      ? ('<li>Funding Source 1: ' + label1 + ' on IO <strong>' + fund1 + '</strong></li>')
      : '<li>Funding Source 1: TBD</li>';
    var htmlFundLine2 = fund2
      ? ('<li>Funding Source 2: ' + label2 + ' on IO <strong>' + fund2 + '</strong></li>')
      : '<li>Funding Source 2: TBD</li>';

    var forwardHtml = '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#333">' +
      '<p>Hi Latrisha, this email is to confirm the payroll details for our new student researcher:</p>' +
      '<ul style="margin:8px 0 16px">' +
      '<li>Student: <strong>' + studentName + '</strong></li>' +
      '<li>Faculty Mentor/Supervisor: <strong>' + facultyName + '</strong> (They will be responsible for approving their hours).</li>' +
      htmlFundLine1 +
      htmlFundLine2 +
      '</ul>' +
      '<p>Please let me know if you need any additional information to get them set up in the system!</p>' +
      '<p>Thanks,<br>Becca</p>' +
      '</div>';

    // Welcome email to student (CC: Becca, PI) — built here, sent below with the payroll email
    var firstName = studentName.split(' ')[0];
    var welcomeSubject = 'Welcome to the AE Research Scholars Program!';

    var hiringParagraph;
    var hiringHtml;
    if (returning) {
      hiringParagraph = 'The position pays $15/hour, and the average time commitment is about 5 hours per week, though some students work up to 10 hours. ' +
        'This is something you and your faculty mentor can decide together based on your project and schedule. ' +
        'Since you are already in the university system from your previous appointment, you do not need to reapply — you\'re all set on the hiring side.';
      hiringHtml = '<p>The position pays $15/hour, and the average time commitment is about 5 hours per week, though some students work up to 10 hours. ' +
        'This is something you and your faculty mentor can decide together based on your project and schedule. ' +
        'Since you are already in the university system from your previous appointment, you do not need to reapply &mdash; you\'re all set on the hiring side.</p>';
    } else {
      hiringParagraph = 'The position pays $15/hour, and the average time commitment is about 5 hours per week, though some students work up to 10 hours. ' +
        'This is something you and your faculty mentor can decide together based on your project and schedule. ' +
        'Please note that you must wait until you are officially in the university system before starting any work. ' +
        'We need you to apply to the position so we can hire you on our end.\n\n' +
        'Please go to https://hr.psu.edu/careers and click on the Penn State Student box, then search by the following JOB/REQ number:\n\n' +
        'REQ_0000082850 — Part-Time AE Research Scholars\n\n' +
        'Once you apply, please let Latrisha know so she can finish the hiring process on our end.';
      hiringHtml = '<p>The position pays $15/hour, and the average time commitment is about 5 hours per week, though some students work up to 10 hours. ' +
        'This is something you and your faculty mentor can decide together based on your project and schedule. ' +
        'Please note that you must wait until you are officially in the university system before starting any work. ' +
        'We need you to apply to the position so we can hire you on our end.</p>' +
        '<p>Please go to <a href="https://hr.psu.edu/careers">hr.psu.edu/careers</a> and click on the <strong>Penn State Student</strong> box, then search by the following JOB/REQ number:</p>' +
        '<p style="margin:12px 0 12px 20px;font-size:15px"><strong>REQ_0000082850</strong> &mdash; Part-Time AE Research Scholars</p>' +
        '<p>Once you apply, please let Latrisha know so she can finish the hiring process on our end.</p>';
    }

    var welcomeBody = 'Dear ' + firstName + ',\n\n' +
      'Welcome to the AE Research Scholars program! We are thrilled to have you join us!!\n\n' +
      'To help you get started and stay connected, we have added you to the official AE Research Scholars channel on Microsoft Teams. This channel is our primary hub for communication, where we post important information about graduate school fellowships, research scholarships, professional development events, and other opportunities relevant to your academic and research career!\n\n' +
      'A key component of the AE Research Scholars program is sharing your work with the broader community. To that end, all student researchers participate in a poster session at the end of each year (April) to present their progress and accomplishments. We will share more details via Teams about this.\n\n' +
      hiringParagraph + '\n\n' +
      'In terms of research mentoring and meetings, your faculty mentor is your primary contact. Some students meet weekly, others monthly, and some prefer quick check-ins via Teams. Have a conversation with your mentor about what works best for both of you and your project. If you run into any issues with this, please reach back out to me—I\'m happy to help.\n\n' +
      'We are looking forward to seeing the great work you will do with ' + facultyName + '! Please don\'t hesitate to reach out if you have any questions.\n\n' +
      'Best regards,\nDoc Nap';

    var welcomeHtml = '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#333">' +
      '<p>Dear ' + firstName + ',</p>' +
      '<p>Welcome to the AE Research Scholars program! We are thrilled to have you join us!!</p>' +
      '<p>To help you get started and stay connected, we have added you to the official <strong>AE Research Scholars channel on Microsoft Teams</strong>. ' +
      'This channel is our primary hub for communication, where we post important information about graduate school fellowships, research scholarships, ' +
      'professional development events, and other opportunities relevant to your academic and research career!</p>' +
      '<p>A key component of the AE Research Scholars program is sharing your work with the broader community. To that end, all student researchers ' +
      'participate in a poster session at the end of each year (April) to present their progress and accomplishments. We will share more details via Teams about this.</p>' +
      hiringHtml +
      '<p>In terms of research mentoring and meetings, your faculty mentor is your primary contact. Some students meet weekly, others monthly, and some prefer ' +
      'quick check-ins via Teams. Have a conversation with your mentor about what works best for both of you and your project. If you run into any issues with this, ' +
      'please reach back out to me&mdash;I\'m happy to help.</p>' +
      '<p>We are looking forward to seeing the great work you will do with ' + facultyName + '! Please don\'t hesitate to reach out if you have any questions.</p>' +
      '<p>Best regards,<br>Doc Nap</p>' +
      '</div>';

    // Held acceptances go only to Becca (set by getHoldReason in apps-script.js). To release
    // one, type OK in its Hold Reason cell and clear its Sent cell; the next run sends both emails.
    var holdReason = (data[i][10] || '').toString().trim();
    if (holdReason && holdReason.toUpperCase() !== 'OK') {
      var heldBody = 'This acceptance is on hold and nothing has gone to Latrisha or the student yet.\n\n' +
        'Why: ' + holdReason + '\n\n' +
        'To send it as is, open the Pending Onboarding sheet (row ' + (i + 1) + '), type OK in Hold Reason and clear Sent. ' +
        'To change the funding, fix the row first.\n\n' +
        '----- Payroll email that would go to Latrisha -----\n\n' + forwardBody;
      GmailApp.sendEmail(ADMIN_EMAIL, 'HOLD: AE Research Scholar payroll for ' + studentName + ' with ' + facultyName, heldBody);
      sheet.getRange(i + 1, 9).setValue('HELD ' + new Date().toISOString());
      continue;
    }

    // Payroll email to Latrisha (CC: Becca, PI — no student)
    var payrollCc = [ADMIN_EMAIL, piEmail].filter(Boolean).join(',');
    GmailApp.sendEmail(FINANCE_EMAIL, 'New AE Research Scholar Payroll Information', forwardBody, { cc: payrollCc, htmlBody: forwardHtml });

    var welcomeCc = [ADMIN_EMAIL, piEmail, FINANCE_EMAIL].filter(Boolean).join(',');
    GmailApp.sendEmail(studentEmail, welcomeSubject, welcomeBody, { cc: welcomeCc, htmlBody: welcomeHtml });

    sheet.getRange(i + 1, 9).setValue(new Date().toISOString());
  }
}

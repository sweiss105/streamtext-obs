// Built-in demo caption feed. Produces the same entries StreamText's
// text-data.ashx returns, so boxes can be tested with no live event.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.STO = root.STO || {}; Object.assign(root.STO, api); }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  // Opens with the passage captured from the live WCTC event on 2026-12-01.
  var DEMO_TEXT = [
    'AN OPPORTUNITY FOR STUDENTS TO EXPAND THEIR LEARNING OUTSIDE OF THE CLASSROOM.',
    'WITH NEARLY 30 STUDENT CLUBS AT WCTC, THERE ARE MANY OPPORTUNITIES FOR INVOLVEMENT AND LEADERSHIP DEVELOPMENT.',
    'ACADEMIC-RELATED CLUBS ARE CONNECTED TO SPECIFIC PROGRAM AREAS, GIVING STUDENTS A CHANCE TO MEET OTHERS IN THEIR FIELD.',
    'MANY CLUBS ALSO TAKE PART IN STATE AND NATIONAL COMPETITIONS EACH SPRING.',
    'IF YOU WOULD LIKE TO START A NEW CLUB, STOP BY THE STUDENT LIFE OFFICE AND WE WILL HELP YOU GET STARTED.',
    '>> THANK YOU. I HAVE A QUESTION ABOUT THE TIME COMMITMENT.',
    'HOW MANY HOURS A WEEK DO MOST STUDENTS SPEND ON CLUB ACTIVITIES?',
    '>> THAT IS A GREAT QUESTION.',
    'MOST CLUBS MEET ONCE OR TWICE A MONTH, SO IT IS USUALLY ONLY A FEW HOURS.',
    'LEADERSHIP ROLES TAKE A LITTLE MORE TIME, BUT THEY ALSO LOOK GREAT ON A RESUME.',
    'WE ALSO OFFER LEADERSHIP WORKSHOPS THROUGHOUT THE SEMESTER, AND THOSE ARE OPEN TO EVERYONE.',
    'YOU CAN FIND THE FULL CALENDAR ON THE COLLEGE WEBSITE OR IN THE STUDENT APP.',
    'BEFORE WE MOVE ON, LET ME REMIND EVERYONE THAT THE INVOLVEMENT FAIR IS NEXT WEDNESDAY IN THE COMMONS FROM 11 TO 1.',
    'EVERY CLUB WILL HAVE A TABLE, AND THERE WILL BE FREE FOOD FOR STUDENTS WHO STOP BY.',
    'NOW I WOULD LIKE TO INTRODUCE OUR NEXT SPEAKER, WHO WILL TALK ABOUT VOLUNTEER OPPORTUNITIES IN WAUKESHA COUNTY.'
  ].join(' ');

  var CORRECTION_EVERY = 25;

  function enc(s) { return encodeURIComponent(s); }

  function buildDemoEntries(text) {
    text = text == null ? DEMO_TEXT : text;
    var tokens = text.split(/\s+/).filter(Boolean);
    var entries = [];
    var wordCount = 0;
    var afterSentence = false;
    tokens.forEach(function (tok) {
      var m = /^(.*?)([.?!,]?)$/.exec(tok);
      var word = m[1], punct = m[2];
      if (afterSentence) entries.push({ format: 'basic', d: '%20' });
      afterSentence = false;
      if (word) {
        wordCount++;
        var last = word.charAt(word.length - 1);
        if (wordCount % CORRECTION_EVERY === 0 && /[A-Z]/.test(last)) {
          entries.push({ format: 'basic', d: enc(' ' + word + last) });
          entries.push({ format: 'basic', d: enc('\b\b' + last) });
        } else {
          entries.push({ format: 'basic', d: enc(' ' + word) });
        }
      }
      if (punct) {
        entries.push({ format: 'basic', d: enc(punct) });
        if (punct !== ',') afterSentence = true;
      }
    });
    return entries;
  }

  function createDemoFeed(opts) {
    var onEntries = opts.onEntries;
    var onStatus = opts.onStatus || function () {};
    var interval = 1000 / (opts.wordsPerSecond || 3);
    var setT = opts.setTimeout || function (fn, ms) { return root.setTimeout(fn, ms); };
    var clearT = opts.clearTimeout || function (t) { return root.clearTimeout(t); };
    var entries = buildDemoEntries();
    var index = 0;
    var closed = false;
    var running = false;
    var timer = null;

    function schedule() {
      timer = setT(tickOnce, interval);
    }

    function tickOnce() {
      timer = null;
      if (!running) return;
      if (!closed) {
        onEntries([entries[index]]);
        index = (index + 1) % entries.length;
      }
      schedule();
    }

    return {
      start: function () {
        if (running) return;
        running = true;
        onStatus(closed ? 'not-active' : 'live');
        schedule();
      },
      stop: function () {
        running = false;
        if (timer) { clearT(timer); timer = null; }
      },
      setClosed: function (value) {
        value = !!value;
        if (value === closed) return;
        closed = value;
        if (running) onStatus(closed ? 'not-active' : 'live');
      }
    };
  }

  return { DEMO_TEXT: DEMO_TEXT, buildDemoEntries: buildDemoEntries, createDemoFeed: createDemoFeed };
});

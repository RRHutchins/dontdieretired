/* Say it in your own words (RUNBOOK §6x row 26; Robin, 22 Dec 2026). PURE parse() plus a small box above the Build my year
   form. It is a list of plain words matched in the browser, not an AI service: nothing is sent, kept or paid for. It only
   fills in the form the reader can see, says what it took from each phrase and what it left out, and builds nothing itself.
   parse(text, { strip: [12 months 'YYYY-MM'] }) → { set: { interests, pace, goal, months }, got: [words], missed: [words] }
   Tested by tools/test_say.js. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.DDRSay = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const MRE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const num = w => NAMES.findIndex(n => n.startsWith(w.toLowerCase().slice(0, 3))) + 1;
  const SEASON = { spring: [3, 4, 5], summer: [6, 7, 8], autumn: [9, 10, 11], fall: [9, 10, 11], winter: [12, 1, 2], christmas: [12] };
  const LOOK = {   // what a phrase can set, first match in each kind wins
    spend: [['free', /\b(no money|nothing to spend|for free|free things|cost(s|ing)? nothing|completely free|broke|skint)\b/], ['u20', /(under|less than|up to|below) ?[£$] ?(20|25)\b/],
      ['low', /\b(money('s| is| will be)? (very |really |a bit |quite )?(tight|short)|tight (on|for) money|cheap(ly|er)?|on a budget|low[- ]cost|save money|saving up|not (much|a lot of) money|can't afford)\b|(under|less than|up to|below) ?[£$] ?1[0-5]0\b/]],
    where: [['abroad', /\b(abroad|overseas|another country|foreign)\b/], ['daytrip', /\b(day trips?|days? out)\b/],
      ['home', /\b(at home|close to home|near(er)? home|stay(ing)? (home|local|put|close)|local(ly)?|nearby|(visit(s|ing)?|staying with) us|(is|are|will be) (visiting|here|staying|over)|comes? to stay|not travell?ing|can't travel)\b/],
      ['away', /\b(go(ing)? away|get away|weekends? away|a trip|travel(ling|ing)?|adventure|holiday|vacation|somewhere new|road trip)\b/]],
    time: [['afternoon', /\b(short of time|not much time|no time|busy|an afternoon|afternoons|a few hours|half a day)\b/], ['weekend', /\b(weekends?)\b/]],
  };
  const OFF = /\b(nothing (planned |at all )?(in|for|please)|leave (it |that |them )?(free|empty|blank)|keep (it |that |them )?(free|clear|empty)|skip|don't plan|no plans|(we're|we are|i'm|i am) (already )?(away|on holiday|on vacation|moving))\b/;
  const TASTER = /\b(tasters?|try (out )?(something|some|lots of|a few|new|different)|something new|new things?|have a go|one[- ]offs?)\b/;
  const GOAL = [['trip', /\b(big trip|trip of a lifetime|big adventure|big holiday|big journey)\b/], ['challenge', /\b(marathon|triathlon|half[- ]marathon|big challenge|physical challenge|a race|ultra)\b/], ['skill', /\b(learn (to|a|an|how)|take up|teach myself|get good at|master)\b/]];
  const PACE = [['weekly', /\b(every week|each week|once a week|weekly|as much as possible|lots of things)\b/], ['few', /\b(a few (big )?things|just a few|not too much|a couple of (big )?things|take it easy)\b/], ['most', /\b(something (every|each|most) months?|every month|once a month|monthly)\b/]];
  const TOPIC = {
    explore: /\b(nature|wildlife|birds?|birdwatching|stars?|stargazing|astronomy|outdoors|countryside|fossils?|puffins?|whales?|gardens?|gardening|flowers|woods|animals)\b/,
    move: /\b(walk(s|ing)?|hik(e|es|ing)|run(ning)?|swim(ming)?|cycl(e|ing)|bik(e|es|ing)|yoga|dance|dancing|tennis|golf|sport|active|fit(ter)?|exercise|marathon|triathlon)\b/,
    think: /\b(art|paint(ing)?|draw(ing)?|pottery|craft(s)?|music|sing(ing)?|guitar|piano|writ(e|ing)|books?|reading|history|languages?|photography|museums?|knit(ting)?|sew(ing)?|theatre|theater)\b/,
    travel: /\b(travel(ling|ing)?|trains?|cities|city breaks?|islands?|road trips?|holidays?|abroad)\b/,
    connect: /\b(friends?|people|clubs?|volunteer(ing)?|grandchildren|grandkids|company|meet (new )?people|community|choir)\b/,
    eat: /\b(food|cook(ing)?|bak(e|ing)|bread|wine|beer|whisky|whiskey|cheese|restaurants?|grow (my|our) own)\b/,
    tech: /\b(computers?|coding|gadgets?|technology)\b/, ai: /\b(artificial intelligence|a\.?i\.?)\b/, earn: /\b(earn|side business|sell(ing)?|part[- ]time (job|work))\b/, money: /\b(pensions?|savings|investing)\b/, curious: /\b(science|inventions?|space|dinosaurs?|engineering)\b/,
  };
  const HEALTH = /\b(knees?|hips?|back(ache| pain)?|heart|arthritis|injur(y|ed)|operation|surgery|ill(ness)?|pregnant|cancer|diabet\w*|asthma|recover(y|ing)|wheelchair|pain)\b/;

  // the months a clause names, as indexes on the strip; null = none named
  function when(c, strip) {
    const at = n => strip.findIndex(m => +m.slice(5) === n), run = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };
    let m = new RegExp('\\b' + MRE + '\\b (?:to|until|till|through|-|–|and|or) (?:the end of )?\\b' + MRE + '\\b').exec(c);
    if (m) { const a = at(num(m[1])), b = at(num(m[2])); if (/ (and|or) /.test(m[0])) return [a, b].sort((x, y) => x - y); return b >= a ? run(a, b) : run(0, b).concat(run(a, 11)); }
    m = new RegExp('\\b(?:until|till|before|up to) (?:the end of )?' + MRE + '\\b').exec(c);
    if (m) { const b = at(num(m[1])) - (/end of/.test(m[0]) ? 0 : 1); return b >= 0 ? run(0, b) : []; }
    m = new RegExp('\\b(?:from|after|since) (?:the end of )?' + MRE + '\\b').exec(c);
    if (m) { const a = at(num(m[1])) + (/after|end of/.test(m[0]) ? 1 : 0); return a <= 11 ? run(a, 11) : []; }
    const out = new Set();
    // "may" is a month only where it reads like one ("in May", "May and June"), not "we may go"
    c.replace(new RegExp('\\b' + MRE + '\\b', 'g'), (w, x, i) => { if (w !== 'may' || /\b(in|during|for|this|next|early|late|mid|and|or|of) ?-?$/.test(c.slice(0, i)) || /^may\b( is|'s|,|$| and\b)/.test(c.slice(i))) out.add(at(num(w))); return w; });
    Object.keys(SEASON).forEach(k => { if (new RegExp('\\b' + k + '\\b').test(c)) SEASON[k].forEach(n => out.add(at(n))); });
    return out.size ? [...out].sort((a, b) => a - b) : null;
  }

  function parse(text, o) {
    const strip = o.strip, set = { interests: [], pace: '', goal: '', months: {} }, got = [], missed = [], no = new Set();
    const clean = String(text || '').slice(0, 1000).replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
    // sentences, then the clauses in them: a clause that names no months takes the ones before it in the same sentence
    clean.split(/(?<=[.!?;])\s+|\n/).forEach(sen => {
      let last = null;
      sen.split(/,(?: and| but| so)? | but | then | although | though |; | and (?=(?:money|we|i|i'd|i'm|my|our|in|from|until|nothing|it's|it|something|then|there|the)\b)/i).map(x => x.replace(/^[\s,]+|[\s.,;!?]+$/g, '')).filter(Boolean).forEach(raw => {
        const c = raw.toLowerCase(), w = when(c, strip); let hit = false;
        const neg = /\b(not|no|don't|hate|dislike|rather not|nothing to do with|without)\b/.test(c), m = {};
        Object.keys(TOPIC).forEach(k => { if (!TOPIC[k].test(c)) return; if (neg && /\b(don't (like|want|enjoy)|hate|dislike|not (keen|interested|into)|no (more )?(sport|walking|running|swimming|crafts?|music|food))\b/.test(c)) { no.add(k); hit = true; } else if (!neg && !set.interests.includes(k)) { set.interests.push(k); hit = true; } });
        if (!neg) { const g = GOAL.find(x => x[1].test(c)); if (g && !set.goal) { set.goal = g[0]; hit = true; } }
        const p = PACE.find(x => x[1].test(c)); if (p) { set.pace = p[0]; hit = true; }
        if (OFF.test(c) && w) m.off = true;
        else { Object.keys(LOOK).forEach(k => { const f = LOOK[k].find(x => x[1].test(c)); if (f) m[k] = f[0]; }); if (TASTER.test(c)) m.taster = true; }
        if (HEALTH.test(c)) { missed.push(raw); if (!Object.keys(m).length) return; }
        const keys = Object.keys(m);
        if (keys.length) {
          // with no month named at all, a setting for money, place or time covers the whole year
          (w || last || strip.map((x, i) => i)).forEach(i => { if (i >= 0 && strip[i]) set.months[strip[i]] = Object.assign({ where: 'any', spend: 'any', time: 'any', taster: false, off: false }, set.months[strip[i]], m); });
          hit = true;
        }
        if (w && w.length) last = w;
        if (hit) got.push(raw); else if (!HEALTH.test(c) && c.split(' ').length > 1) missed.push(raw);
      });
    });
    set.interests = set.interests.filter(k => !no.has(k));
    return { set, got, missed, health: HEALTH.test(clean.toLowerCase()) };
  }
  return { parse, when };
});

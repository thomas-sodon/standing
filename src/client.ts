// Browser script for the client booking page. Plain ES2017, no template literals,
// built with DOM methods (textContent) so no booking data is ever parsed as HTML.

export const CLIENT_SCRIPT = String.raw`
(function () {
  var cfg = JSON.parse(document.getElementById("cfg").textContent);
  var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || cfg.ownerTimezone;
  var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: tz });
  var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: tz });
  var fmtFull = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });
  // On small screens the date choices leave out the year, so each one fits its dropdown.
  var narrow = window.matchMedia && window.matchMedia("(max-width:640px)").matches;
  var fmtDate = narrow ? new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz }) : fmtFull;
  var state = { first: null, nextFrom: null, plan: null, checked: null, dayRows: {}, loaded: false };

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function show(id, on) { $(id).hidden = !on; }
  function error(id, msg) { $(id).textContent = msg || ""; }
  function api(path, body) {
    var opts = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
    return fetch("/b/" + cfg.linkId + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
        return j;
      });
    });
  }

  $("tz-note").textContent = "Times are shown in " + tz.replace(/_/g, " ") + "." +
    (tz !== cfg.ownerTimezone ? " Sessions repeat at the same clock time in " + cfg.ownerTimezone.replace(/_/g, " ") + ", where " + cfg.ownerName + " is." : "");

  function loadSlots(from) {
    error("slots-error");
    $("more").disabled = true;
    api("/slots" + (from ? "?from=" + encodeURIComponent(from) : "")).then(function (j) {
      var box = $("slots");
      if (!state.loaded) { box.textContent = ""; state.loaded = true; }
      j.slots.forEach(function (s) {
        // A day can straddle two pages of results: keep adding to its row.
        var d = fmtDay.format(new Date(s));
        var row = state.dayRows[d];
        if (!row) {
          box.appendChild(el("h3", { class: "small" }, d));
          row = el("div", { class: "slots" });
          box.appendChild(row);
          state.dayRows[d] = row;
        }
        var b = el("button", { type: "button", "data-start": s }, fmtTime.format(new Date(s)));
        b.addEventListener("click", function () { pickFirst(s, b); });
        row.appendChild(b);
      });
      if (j.slots.length === 0 && !from) box.appendChild(el("p", { class: "muted" }, "No open times in the next two weeks."));
      state.nextFrom = j.nextFrom;
      $("more").textContent = "Show later dates";
      $("more").disabled = !j.nextFrom;
    }).catch(function (e) {
      error("slots-error", e.message);
      if (!state.loaded) { $("slots").textContent = ""; $("more").textContent = "Try again"; }
      $("more").disabled = false;
    });
  }
  // Before anything has loaded, the button retries the first page.
  $("more").addEventListener("click", function () { loadSlots(state.loaded ? state.nextFrom : null); });

  function pickFirst(s, btn) {
    state.first = s;
    state.checkSeq = (state.checkSeq || 0) + 1;
    Array.prototype.forEach.call(document.querySelectorAll(".slots button"), function (b) { b.classList.remove("on"); });
    btn.classList.add("on");
    $("first-label").textContent = fmtFull.format(new Date(s));
    show("step-repeat", true);
    show("step-dates", false);
    show("step-details", false);
    $("step-repeat").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  var count = $("count");
  for (var n = 2; n <= cfg.maxSessions; n++) count.appendChild(el("option", { value: String(n) }, String(n) + " sessions"));
  count.value = String(Math.min(8, cfg.maxSessions));
  if (!cfg.allowBiweekly) $("interval-2-row").hidden = true;
  // Changing how often or how many means the dates shown no longer apply.
  function staleDates() { state.checkSeq = (state.checkSeq || 0) + 1; show("step-dates", false); show("step-details", false); }
  count.addEventListener("change", staleDates);
  Array.prototype.forEach.call(document.querySelectorAll("input[name=interval]"), function (r) { r.addEventListener("change", staleDates); });

  $("check").addEventListener("click", function () {
    error("check-error");
    $("check").disabled = true;
    var interval = document.querySelector("input[name=interval]:checked").value;
    var request = { first: state.first, interval: Number(interval), count: Number(count.value) };
    var seq = state.checkSeq = (state.checkSeq || 0) + 1;
    api("/check", request).then(function (j) {
      // Ignore an answer for choices the client has since changed.
      if (seq !== state.checkSeq) return;
      state.plan = j.occurrences;
      state.checked = request;
      renderPlan();
      show("step-dates", true);
      show("step-details", true);
      $("step-dates").scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (e) { error("check-error", e.message); }).then(function () { $("check").disabled = false; });
  });

  function renderPlan() {
    var body = $("plan");
    body.textContent = "";
    var problems = 0;
    state.plan.forEach(function (o, i) {
      var tr = el("tr");
      tr.appendChild(el("td", null, String(i + 1)));
      var when = el("td");
      var choice;
      if (o.status === "available") {
        choice = el("select", { "data-i": String(i), "aria-label": "Session " + (i + 1) });
        choice.appendChild(el("option", { value: o.start }, fmtDate.format(new Date(o.start))));
        choice.appendChild(el("option", { value: "" }, "Skip this week"));
        when.appendChild(choice);
        tr.appendChild(when);
        tr.appendChild(el("td", { class: "ok" }, "Open"));
      } else {
        problems++;
        choice = el("select", { "data-i": String(i), "aria-label": "Session " + (i + 1) });
        o.alternatives.forEach(function (a) { choice.appendChild(el("option", { value: a }, fmtDate.format(new Date(a)) + " (instead)")); });
        choice.appendChild(el("option", { value: "" }, "Skip this week"));
        when.appendChild(el("div", { class: "muted small" }, fmtDate.format(new Date(o.start))));
        when.appendChild(choice);
        tr.appendChild(when);
        var why = o.status === "past" ? "In the past" : "Not open: " + (o.reasons.join(", ") || "unavailable");
        tr.appendChild(el("td", { class: "warn" }, why));
      }
      body.appendChild(tr);
    });
    $("plan-summary").textContent = problems === 0
      ? "Every date is open."
      : problems + (problems === 1 ? " date isn't" : " dates aren't") + " open. Pick another time that day, or skip it.";
    updateBookLabel();
  }

  function chosen() {
    return Array.prototype.map.call(document.querySelectorAll("#plan select"), function (s) { return s.value; })
      .filter(function (v) { return v; });
  }
  function updateBookLabel() {
    var n = chosen().length;
    $("book").textContent = "Book " + n + (n === 1 ? " session" : " sessions");
    $("book").disabled = n === 0;
  }
  $("plan").addEventListener("change", updateBookLabel);

  // Location and questions.
  var locBox = $("locations");
  if (cfg.locations.length > 1) {
    locBox.appendChild(el("label", null, "Where to meet"));
    cfg.locations.forEach(function (l) {
      var id = "loc-" + l.index;
      var row = el("div", { class: "row" });
      var r = el("input", { type: "radio", name: "loc", id: id, value: String(l.index) });
      r.addEventListener("change", locationChanged);
      row.appendChild(r);
      row.appendChild(el("label", { for: id, style: "font-weight:400;margin:0" }, l.label + (l.detail ? " - " + l.detail : "")));
      locBox.appendChild(row);
    });
  } else if (cfg.locations.length === 1) {
    var only = cfg.locations[0];
    locBox.appendChild(el("p", { class: "muted small" }, "Where: " + only.label + (only.detail ? " - " + only.detail : "")));
  }
  function currentLocation() {
    if (cfg.locations.length === 1) return cfg.locations[0];
    var r = document.querySelector("input[name=loc]:checked");
    return r ? cfg.locations[Number(r.value)] : null;
  }
  function locationChanged() {
    var l = currentLocation();
    $("loc-input-row").hidden = !(l && l.ask);
    if (l && l.ask) $("loc-input-label").textContent = l.ask;
  }
  locationChanged();

  var qBox = $("questions");
  cfg.questions.forEach(function (q) {
    var id = "q-" + q.position;
    qBox.appendChild(el("label", { for: id }, q.name + (q.required ? "" : " (optional)")));
    var input;
    if (q.type === "single_select" && !q.include_other) {
      input = el("select", { id: id });
      input.appendChild(el("option", { value: "" }, "Choose one"));
      q.answer_choices.forEach(function (c) { input.appendChild(el("option", { value: c }, c)); });
    } else if (q.type === "text") {
      input = el("textarea", { id: id, rows: "3" });
    } else {
      input = el("input", { id: id, type: q.type === "phone_number" ? "tel" : "text" });
      if (q.answer_choices && q.answer_choices.length) input.setAttribute("placeholder", q.answer_choices.join(", "));
    }
    input.setAttribute("data-position", String(q.position));
    qBox.appendChild(input);
  });

  $("book").addEventListener("click", function () {
    error("book-error");
    var answers = {};
    Array.prototype.forEach.call(qBox.querySelectorAll("[data-position]"), function (i) { answers[i.getAttribute("data-position")] = i.value; });
    var l = currentLocation();
    $("book").disabled = true;
    $("book").textContent = "Booking...";
    api("/book", {
      name: $("name").value,
      email: $("email").value,
      textReminderNumber: $("sms").value,
      timezone: tz,
      locationIndex: l ? l.index : null,
      locationInput: l && l.ask ? $("loc-input").value : null,
      answers: answers,
      first: state.checked.first,
      interval: state.checked.interval,
      count: state.checked.count,
      starts: chosen()
    }).then(function (j) {
      window.location.href = j.manageUrl;
    }).catch(function (e) {
      error("book-error", e.message);
      updateBookLabel();
    });
  });

  loadSlots(null);
})();
`;

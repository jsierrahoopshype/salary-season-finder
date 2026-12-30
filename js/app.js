/* ============================================
   HoopsMatic Salary Season Finder
   Main Application Logic
   ============================================ */

(function () {
  "use strict";

  // ---- State ----
  let DATA = null;        // raw loaded data
  let filtered = [];      // current filtered results
  let sortCol = "salary";
  let sortDir = "desc";   // "asc" or "desc"
  let activePreset = null;
  let _exactLeagueRank = null;  // set by cell click for exact rank match
  let _exactPos = null;          // set by cell click for exact position match
  let _teammateFilter = null;    // set by teammate preset: Set of "TEAM|SEASON" keys
  let _teammateLabel = null;     // name of the star player for breadcrumb display
  let _teammateExclude = null;   // star player name to exclude from results
  let _undraftedFilter = false;   // filter for undrafted players only
  let _savedRankVis = null;       // saved rank column visibility when entering combined mode
  let DEFAULT_SEASON = null;      // newest fully-rostered season; see computeDefaultSeason()
  let _drawerReturnFocus = null;  // element focus returns to when the mobile drawer closes
  let _exactPlayer = null;        // lowercased name pinned by a suggestion pick
  let PLAYER_INDEX = [];          // one entry per player, for the suggestion list

  /* The table holds every result; rows past the first ROWS_STEP wait hidden
     behind "Show 50 more of N". How many are showing, which rows are open on a
     phone and the scroll are kept in the browser's history entry, with the sort and
     the columns (the filters are already in the address), so Back returns to the same
     place. Nothing is stored on the device. */
  const ROWS_STEP = 50;
  let shownRows = ROWS_STEP;
  let _returning = (window.history && window.history.state && window.history.state.ssf) || null;

  // The mobile filter drawer breakpoint — the value the tool already shipped.
  const DRAWER_MEDIA = "(max-width: 768px)";

  // Column definitions
  const COLUMNS = [
    { key: "rank",              label: "#",           type: "rank",   default: true,  sortable: false },
    { key: "player",            label: "Player",      type: "text",   default: true,  sortable: true  },
    { key: "season",            label: "Season",      type: "text",   default: true,  sortable: true  },
    { key: "team",              label: "Team",        type: "text",   default: true,  sortable: true  },
    { key: "age",               label: "Age",         type: "num",    default: true,  sortable: true  },
    { key: "salary",            label: "Salary",      type: "salary", default: true,  sortable: true  },
    { key: "salary_cap_pct",    label: "Cap%",        type: "pct",    default: true,  sortable: true  },
    { key: "salary_rank_league",label: "Lg Rank",     type: "num",    default: true,  sortable: true  },
    { key: "years_exp",         label: "Exp",         type: "num",    default: true,  sortable: true  },
    { key: "ppg",               label: "PPG",         type: "stat",   default: true,  sortable: true  },
    { key: "rpg",               label: "RPG",         type: "stat",   default: true,  sortable: true  },
    { key: "apg",               label: "APG",         type: "stat",   default: true,  sortable: true  },
    { key: "spg",               label: "SPG",         type: "stat",   default: false, sortable: true  },
    { key: "bpg",               label: "BPG",         type: "stat",   default: false, sortable: true  },
    { key: "gp",                label: "GP",          type: "num",    default: true,  sortable: true  },
    { key: "fg_pct",            label: "FG%",         type: "pct3",   default: false, sortable: true  },
    { key: "tp_pct",            label: "3P%",         type: "pct3",   default: false, sortable: true  },
    { key: "ft_pct",            label: "FT%",         type: "pct3",   default: false, sortable: true  },
    { key: "cost_per_point",    label: "$/Point",     type: "salary", default: false, sortable: true  },
    { key: "cost_per_game",     label: "$/Game",      type: "salary", default: false, sortable: true  },
    { key: "career_earnings",   label: "Career $",    type: "salary", default: true,  sortable: true  },
    { key: "awards",            label: "Awards",      type: "awards", default: false, sortable: false },
    { key: "pos",               label: "Pos",         type: "text",   default: false, sortable: true  },
    { key: "nationality",       label: "Nat.",        type: "text",   default: false, sortable: true  },
    { key: "college",           label: "College/Club",type: "text",   default: false, sortable: true  },
    { key: "draft_pick",        label: "Pick",        type: "num",    default: false, sortable: true  },
    { key: "draft_year",        label: "Draft Yr",   type: "num",    default: false, sortable: true  },
  ];

  /* The alignment class a column carries, on its header and on its cells
     alike. One function answers for both, so a header can never be aligned
     one way and the column under it another: figures right, words left. */
  function columnClass(col) {
    if (col.key === "rank") return "rank";
    if (col.key === "player") return "player-name";
    if (col.key === "awards") return "awards-cell";
    if (col.type === "salary") return "salary";
    if (col.type === "num" || col.type === "stat" ||
        col.type === "pct" || col.type === "pct3") return "num";
    return "text-cell";
  }

  // Track which columns are visible
  let visibleCols = {};

  /* Link a player name to his pre-rendered salary history page.

     The slugs come from js/player-pages.js, which scripts/prerender_pages.py
     writes from the same data/slugs.json the pages are built with, so a link
     here and a file there can never disagree. With that file absent the name
     renders as plain text and nothing breaks. */
  // Absolute, always. GitHub Pages serves this same file on github.io, and a
  // relative href would keep a reader on that host instead of hoopsmatic.com.
  function playerPageLink(name, season) {
    var pages = window.HoopsMaticPlayerPages;
    if (!pages || typeof pages.playerUrl !== "function") return escHtml(String(name));
    var url = pages.playerUrl(name, season);
    if (!url) return escHtml(String(name));
    return '<a class="player-page-link" href="' + escAttr(url) + '">' +
      escHtml(String(name)) + "</a>";
  }

  // ---- Formatting Helpers ----
  function fmtSalary(val) {
    if (val == null) return "-";
    return "$" + Math.round(val).toLocaleString("en-US");
  }

  // A share of the cap small enough to round to nothing is not nothing. "0.0%"
  // beside a real $20,000 reads as a missing figure or a free player; "<0.1%"
  // says what is true, which is that the number is below what this column can
  // show. Zero itself still prints 0.0%, because there the rounding hides
  // nothing. The shooting columns below keep plain rounding: a man who has
  // missed every shot took none of anything, so 0.0% is the fact there.
  //
  // The entity is deliberate. Both callers drop this into an HTML string, and
  // the prerender runs this same component to write the season table into a
  // page, where a bare "<" would open a tag that never closes.
  function fmtPct(val) {
    if (val == null) return "-";
    if (val > 0 && val < 0.05) return "&lt;0.1%";
    return val.toFixed(1) + "%";
  }

  function fmtPct3(val) {
    if (val == null) return "-";
    // If value > 1, assume it's already a percentage
    if (val > 1) return val.toFixed(1) + "%";
    return (val * 100).toFixed(1) + "%";
  }

  function fmtStat(val) {
    if (val == null) return "-";
    return val.toFixed(1);
  }

  function fmtNum(val) {
    if (val == null) return "-";
    return String(val);
  }

  // Badge text only. The full award name stays in data-award (so a click still
  // filters by it) and in the title, so nothing is lost by shortening.
  var AWARD_LABELS = {
    "Most Valuable Player": "MVP",
    "Finals MVP": "Finals MVP",
    "All-Star MVP": "All-Star MVP",
    "All-NBA First Team": "All-NBA 1st",
    "All-NBA Second Team": "All-NBA 2nd",
    "All-NBA Third Team": "All-NBA 3rd",
    "All-Defensive First Team": "All-Def 1st",
    "All-Defensive Second Team": "All-Def 2nd",
    "All-Rookie First Team": "All-Rookie 1st",
    "All-Rookie Second Team": "All-Rookie 2nd",
    "Defensive Player of the Year": "DPOY",
    "Defensive Player of the Month": "DPOM",
    "Most Improved Player": "MIP",
    "Rookie of the Year": "ROY",
    "Sixth Man of the Year": "6th Man",
    "Clutch Player of the Year": "Clutch POY",
    "NBA Champion": "Champion",
    "NBA Cup Champion": "Cup Champion"
  };

  function awardLabel(name) {
    return AWARD_LABELS[name] || name;
  }

  /**
   * The award chips the filter panel offers, in the order index.html lists
   * them. Kept here as well as in the markup because a pre-rendered page has
   * to resolve a badge to a filter with no DOM to read; a test holds the two
   * copies to the same list.
   */
  var AWARD_FILTER_CHIPS = [
    "All-Star", "Most Valuable Player", "All-NBA", "All-Defensive",
    "Defensive Player of the Year", "Most Improved Player",
    "Rookie of the Year", "Sixth Man of the Year", "NBA Champion",
    "Player of the Week", "Player of the Month",
    "Defensive Player of the Month",
  ];

  /**
   * The hash that reproduces a click on one award badge.
   *
   * Same resolution the click handler uses: case-insensitive substring against
   * each chip, falling back to "has any award" for an award with no chip of
   * its own, so a link and a click land on the same result set.
   *
   * @param {string} award the award name as the data carries it
   * @returns {string} the hash body, with no leading "#"
   */
  function awardFilterHash(award) {
    var lower = String(award || "").toLowerCase();
    var hit = AWARD_FILTER_CHIPS.filter(function (chip) {
      return lower.indexOf(chip.toLowerCase()) >= 0;
    });
    if (hit.length === 0) return "has_award=1";
    return "awards=" + encodeURIComponent(hit.join(","));
  }

  /**
   * Every award as its own badge, never truncated.
   *
   * @param {Array}  list       award names, already in the order to print
   * @param {Object} [counts]   name -> how many times it was won
   * @param {boolean} clickable wire the badge for click-to-filter
   * @param {string}  [href]    tool root; each badge becomes a link to the
   *                            tool filtered to that award
   */
  function awardBadges(list, counts, clickable, href) {
    if (!list || list.length === 0) return "-";
    return list.map(function (a) {
      var cls = "award-badge";
      if (clickable) cls += " clickable";
      if (a.indexOf("All-Star") >= 0) cls += " all-star";
      if (a.indexOf("Most Valuable Player") >= 0 || a === "Finals MVP") cls += " mvp";
      var n = counts && counts[a] ? counts[a] : 1;
      var text = escHtml(awardLabel(a)) + (n > 1 ? ' <span class="award-count">\u00d7' + n + "</span>" : "");
      var title = escAttr(a + (n > 1 ? " (" + n + ")" : ""));
      if (href) {
        return '<a class="' + cls + '" href="' + escAttr(href + "#" + awardFilterHash(a)) +
          '" title="' + title + '">' + text + "</a>";
      }
      var dataAttr = clickable ? ' data-award="' + escAttr(a) + '"' : "";
      return '<span class="' + cls + '"' + dataAttr + ' title="' + title + '">' + text + "</span>";
    }).join(" ");
  }

  function fmtCell(col, val, record) {
    switch (col.type) {
      case "salary": return fmtSalary(val);
      case "pct":    return fmtPct(val);
      case "pct3":   return fmtPct3(val);
      case "stat":   return fmtStat(val);
      case "num":    return fmtNum(val);
      case "awards":
        return awardBadges(val, record && record.award_counts, true);
      default: return val || "-";
    }
  }

  function escHtml(str) {
    if (!str) return "";
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function escAttr(str) {
    if (!str) return "";
    return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function parseMoney(str) {
    if (!str) return null;
    str = str.replace(/[$,\s]/g, "");
    var n = parseFloat(str);
    return isNaN(n) ? null : n;
  }

  function parseNum(str) {
    if (!str && str !== 0) return null;
    var n = parseFloat(str);
    return isNaN(n) ? null : n;
  }

  // Season to sort key (ending year)
  function seasonYear(s) {
    if (!s) return 0;
    var p = s.split("-");
    if (p.length !== 2) return 0;
    var start = parseInt(p[0], 10);
    var endShort = parseInt(p[1], 10);
    if (isNaN(start) || isNaN(endShort)) return 0;
    var century = Math.floor(start / 100) * 100;
    var end = century + endShort;
    if (end <= start) end += 100;
    return end;
  }

  // Newest season the tool should open on.
  // Future seasons are in the data but only carry contracts already signed, so they
  // thin out fast (2027-28 has 341 salary records where 2026-27 has 580). Walk the
  // list newest-first and take the first season that looks fully rostered, i.e. at
  // least 15 paid players per team. Falls back to the newest season with any salary,
  // then to the newest key in the file.
  function computeDefaultSeason() {
    var seasons = DATA.seasons_list || [];
    var teamCount = (DATA.teams || []).length || 30;
    var minRostered = teamCount * 15;

    var counts = {};
    (DATA.seasons || []).forEach(function (r) {
      if (r.salary) counts[r.season] = (counts[r.season] || 0) + 1;
    });

    for (var i = 0; i < seasons.length; i++) {
      if ((counts[seasons[i]] || 0) >= minRostered) return seasons[i];
    }
    for (var j = 0; j < seasons.length; j++) {
      if (counts[seasons[j]]) return seasons[j];
    }
    return seasons[0] || "";
  }

  // The "Last 5", "Last 10" and "Since 1990" buttons track the current season. They
  // carry data-to="latest" plus an optional data-from-offset counted in seasons.
  // Resolve both to real season strings here so the click handler stays unchanged.
  function resolveSeasonPresets() {
    var seasons = DATA.seasons_list || [];   // newest first
    var defaultIdx = seasons.indexOf(DEFAULT_SEASON);
    if (defaultIdx < 0) defaultIdx = 0;

    document.querySelectorAll(".season-preset-btn").forEach(function (btn) {
      if (btn.dataset.to === "latest") btn.dataset.to = DEFAULT_SEASON;
      var offset = parseInt(btn.dataset.fromOffset, 10);
      if (!isNaN(offset)) {
        var idx = Math.min(defaultIdx + offset, seasons.length - 1);
        btn.dataset.from = seasons[idx] || seasons[seasons.length - 1] || "";
      }
    });
  }

  // ---- Data Loading ----
  function loadData() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "data/data.json", true);
    xhr.onload = function () {
      if (xhr.status === 200) {
        try {
          DATA = JSON.parse(xhr.responseText);
          init();
        } catch (e) {
          showError("Failed to parse data: " + e.message);
        }
      } else {
        showError("Failed to load data (HTTP " + xhr.status + ")");
      }
    };
    xhr.onerror = function () {
      showError("Network error loading data");
    };
    xhr.send();
  }

  function showError(msg) {
    var el = document.getElementById("loading");
    el.innerHTML = '<div style="color:#d93025;font-size:14px;">' + escHtml(msg) + "</div>";
  }

  // ---- Initialization ----
  function init() {
    document.getElementById("loading").style.display = "none";

    // Detect which fields have data (sample first 200 records)
    var sample = (DATA.seasons || []).slice(0, 200);
    var hasData = {};
    COLUMNS.forEach(function (col) {
      if (col.key === "rank") return;
      hasData[col.key] = sample.some(function (r) {
        var v = r[col.key];
        return v != null && v !== "" && (!Array.isArray(v) || v.length > 0);
      });
    });

    // Init visible columns: use default, but hide columns with no data
    COLUMNS.forEach(function (col) {
      if (col.key === "rank") {
        visibleCols[col.key] = true;
      } else if (!hasData[col.key]) {
        visibleCols[col.key] = false;
      } else {
        visibleCols[col.key] = col.default;
      }
    });

    if (hasData["career_earnings"]) visibleCols["career_earnings"] = true;
    if (hasData["years_exp"]) visibleCols["years_exp"] = true;
    if (!hasData["team"]) visibleCols["team"] = false;
    if (!hasData["age"]) visibleCols["age"] = false;

    DEFAULT_SEASON = computeDefaultSeason();
    resolveSeasonPresets();

    populateFilters();
    buildColumnToggles();
    bindEvents();
    populatePresets();
    buildPlayerIndex();
    watchSiteNavHeight();
    watchMobileTopOffset();

    loadStateFromURL();
    applyFilters();
    window.addEventListener("pagehide", saveListPlace);
    document.getElementById("moreRows").addEventListener("click", showMoreRows);
    // Coming back to the list: same rows, same place, and no drawer over them.
    if (_returning) {
      restoreListPlace(_returning);
      return;
    }

    // Below the desktop breakpoint the drawer starts OPEN: the filters are what
    // a phone visitor came for, and the results they would otherwise see first
    // are one default season deep. Closing it is a × in the drawer header, the
    // "Show Results" button or a backdrop tap, and the fixed "Filters (n)"
    // button under the site nav opens it again at any scroll position. No focus
    // grab on load — the drawer is already the thing on screen.
    // Desktop keeps the rail as a permanent column and is untouched.
    if (window.matchMedia && window.matchMedia(DRAWER_MEDIA).matches) {
      openDrawer({ focus: false });
    }
  }

  // ---- Populate filter dropdowns ----
  function populateFilters() {
    // Season dropdowns
    var fromSel = document.getElementById("seasonFrom");
    var toSel = document.getElementById("seasonTo");
    var seasons = DATA.seasons_list || [];

    // From: oldest first
    var seasonsAsc = seasons.slice().reverse();
    seasonsAsc.forEach(function (s) {
      fromSel.appendChild(new Option(s, s));
    });

    // To: newest first
    seasons.forEach(function (s) {
      toSel.appendChild(new Option(s, s));
    });

    // Default: newest fully-rostered season only
    var defaultSeason = DEFAULT_SEASON;
    fromSel.value = seasons.indexOf(defaultSeason) >= 0 ? defaultSeason : seasonsAsc[0] || "";
    toSel.value = seasons.indexOf(defaultSeason) >= 0 ? defaultSeason : seasons[0] || "";

    // Teams
    var teamSel = document.getElementById("teamFilter");
    (DATA.teams || []).forEach(function (t) {
      teamSel.appendChild(new Option(t, t));
    });

    // Nationality
    var natSel = document.getElementById("nationality");
    var nats = new Set();
    (DATA.seasons || []).forEach(function (r) {
      if (r.nationality) nats.add(r.nationality);
    });
    Array.from(nats).sort().forEach(function (n) {
      natSel.appendChild(new Option(n, n));
    });

    // College/Club - searchable autocomplete
    var collegeInput = document.getElementById("collegeFilter");
    var collegeDropdown = document.getElementById("collegeDropdown");
    var collegeList = [];
    var colleges = new Set();
    (DATA.seasons || []).forEach(function (r) {
      if (r.college) colleges.add(r.college);
    });
    collegeList = Array.from(colleges).sort();

    collegeInput.addEventListener("input", function () {
      var q = collegeInput.value.toLowerCase().trim();
      collegeDropdown.innerHTML = "";
      if (!q) { collegeDropdown.style.display = "none"; applyFilters(); return; }
      var matches = collegeList.filter(function(c) { return c.toLowerCase().indexOf(q) >= 0; });
      if (matches.length === 0) { collegeDropdown.style.display = "none"; return; }
      matches.slice(0, 15).forEach(function(c) {
        var div = document.createElement("div");
        div.className = "autocomplete-item";
        div.textContent = c;
        div.addEventListener("mousedown", function(e) {
          e.preventDefault();
          collegeInput.value = c;
          collegeDropdown.style.display = "none";
          applyFilters();
        });
        collegeDropdown.appendChild(div);
      });
      collegeDropdown.style.display = "block";
    });
    collegeInput.addEventListener("blur", function() {
      setTimeout(function() { collegeDropdown.style.display = "none"; }, 150);
    });
    collegeInput.addEventListener("focus", function() {
      if (collegeInput.value) collegeInput.dispatchEvent(new Event("input"));
    });
  }

  // ---- Column toggles ----
  function buildColumnToggles() {
    var container = document.getElementById("colToggles");
    container.innerHTML = "";
    COLUMNS.forEach(function (col) {
      if (col.key === "rank") return; // always shown
      var btn = document.createElement("button");
      btn.className = "col-toggle" + (visibleCols[col.key] ? " active" : "");
      btn.textContent = col.label;
      btn.setAttribute("data-col", col.key);
      btn.addEventListener("click", function () {
        visibleCols[col.key] = !visibleCols[col.key];
        btn.classList.toggle("active", visibleCols[col.key]);
        renderTable();
      });
      container.appendChild(btn);
    });
  }

  // ---- Event Binding ----
  function bindEvents() {
    // Filter section collapse
    document.querySelectorAll(".filter-section-header").forEach(function (hdr) {
      hdr.addEventListener("click", function () {
        hdr.parentElement.classList.toggle("collapsed");
      });
    });

    // Sidebar toggle (mobile slide-out drawer) — see the drawer helpers below
    var overlay = document.getElementById("sidebarOverlay");

    var burger = document.getElementById("mobileBurger");
    if (burger) {
      burger.addEventListener("click", function () {
        openDrawer();
      });
    }

    var drawerClose = document.getElementById("drawerCloseBtn");
    if (drawerClose) {
      drawerClose.addEventListener("click", function () {
        closeDrawer();
      });
    }

    // Backdrop tap
    overlay.addEventListener("click", function () {
      closeDrawer();
    });

    // Escape closes the drawer; Tab stays inside it while it is open
    document.addEventListener("keydown", function (e) {
      if (!isDrawerOpen()) return;
      if (e.key === "Escape" || e.key === "Esc") {
        e.preventDefault();
        closeDrawer();
      } else if (e.key === "Tab") {
        trapDrawerTab(e);
      }
    });

    // Mobile: "Show Results" closes the drawer (filter state is untouched)
    var showResultsBtn = document.getElementById("showResultsBtn");
    if (showResultsBtn) {
      showResultsBtn.addEventListener("click", function () {
        applyFilters();
        closeDrawer();
      });
    }

    // Leaving the mobile breakpoint with the drawer open would strand the scroll
    // lock on a desktop layout that has no drawer to close.
    if (window.matchMedia) {
      var mq = window.matchMedia(DRAWER_MEDIA);
      var onChange = function () {
        if (!mq.matches && isDrawerOpen()) closeDrawer({ restoreFocus: false });
      };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    // Clickable table cells (event delegation)
    document.getElementById("tableBody").addEventListener("click", function (e) {
      // The player name is a link to his own salary history page. Let the
      // browser have that click; the rest of the cell still filters.
      if (e.target.closest("a.player-page-link")) return;
      var more = e.target.closest(".row-more button");
      if (more) {
        toggleRow(more, more.getAttribute("aria-expanded") !== "true");
        return;
      }
      var badge = e.target.closest(".award-badge[data-award]");
      if (badge) {
        handleCellClick("awards", badge.dataset.award);
        return;
      }
      // Multi-team clickable spans (e.g. "MIL, POR" where each is separate)
      var teamLink = e.target.closest(".team-link[data-col]");
      if (teamLink) {
        handleCellClick(teamLink.dataset.col, teamLink.dataset.val);
        return;
      }
      var cell = e.target.closest("td[data-col]");
      if (cell) {
        handleCellClick(cell.dataset.col, cell.dataset.val);
      }
    });

    // Same click-to-filter contract inside the player season table
    document.getElementById("playerView").addEventListener("click", function (e) {
      var badge = e.target.closest(".award-badge[data-award]");
      if (badge) {
        handleCellClick("awards", badge.dataset.award);
        return;
      }
      var teamLink = e.target.closest(".team-link[data-col]");
      if (teamLink) handleCellClick(teamLink.dataset.col, teamLink.dataset.val);
    });

    // Breadcrumb navigation (Home resets to default)
    document.getElementById("breadcrumbHome").addEventListener("click", breadcrumbHome);

    // Clear filters
    document.getElementById("clearFiltersBtn").addEventListener("click", clearFilters);


    // Share
    document.getElementById("shareBtn").addEventListener("click", shareURL);

    // Shuffle presets button
    document.getElementById("shufflePresetsBtn").addEventListener("click", function () {
      populatePresets();
    });

    // Season presets
    document.querySelectorAll(".season-preset-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var wasActive = btn.classList.contains("active");
        document.querySelectorAll(".season-preset-btn").forEach(function (b) { b.classList.remove("active"); });
        if (wasActive) {
          // Reset to full range
          var seasons = DATA.seasons_list || [];
          var asc = seasons.slice().reverse();
          document.getElementById("seasonFrom").value = asc[0] || "";
          document.getElementById("seasonTo").value = seasons[0] || "";
        } else {
          btn.classList.add("active");
          document.getElementById("seasonFrom").value = btn.dataset.from;
          document.getElementById("seasonTo").value = btn.dataset.to;
        }
        applyFilters();
      });
    });

    // Filter chips (position, awards)
    document.querySelectorAll(".filter-checks .filter-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        chip.classList.toggle("active");
        applyFilters();
      });
    });

    // Has any award checkbox
    document.getElementById("hasAnyAward").addEventListener("change", function () {
      applyFilters();
    });

    // Combine seasons toggle
    document.getElementById("combineToggle").addEventListener("change", function () {
      applyFilters();
    });

    // Input-based filters: debounced
    var debounceTimer = null;
    var filterInputIds = [
      "salaryMin", "salaryMax", "capPctMin", "capPctMax",
      "cppMin", "cppMax", "cpgMin", "cpgMax",
      "earningsMin", "earningsMax",
      "ageMin", "ageMax", "expMin", "expMax",
      "draftMin", "draftMax", "draftYearMin", "draftYearMax",
      "ppgMin", "ppgMax", "rpgMin", "rpgMax", "apgMin", "apgMax",
      "fgPctMin", "fgPctMax", "tpPctMin", "tpPctMax", "ftPctMin", "ftPctMax",
      "gpMin", "gpMax",
    ];
    filterInputIds.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener("input", function () {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(function () {
            applyFilters();
          }, 300);
        });
      }
    });

    // Select-based filters
    ["seasonFrom", "seasonTo", "leagueRank", "teamFilter", "nationality", "collegeFilter"].forEach(function (id) {
      document.getElementById(id).addEventListener("change", function () {
        applyFilters();
      });
    });

    // Player search: a suggestion list, not a plain autocomplete (see below)
    setupPlayerSuggest();
  }

  /* ============================================
     Mobile filter drawer
     Below DRAWER_MEDIA the rail is an overlay drawer over the results: it starts
     closed, the sticky "Filters (n)" button opens it, and a close button,
     Escape, a backdrop tap or "Show Results" close it again. None of this runs
     on desktop, where the rail is a permanent column.
     ============================================ */

  function isDrawerOpen() {
    var sb = document.getElementById("sidebar");
    return !!sb && sb.classList.contains("drawer-open");
  }

  function drawerFocusables() {
    var sb = document.getElementById("sidebar");
    if (!sb) return [];
    var sel = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.prototype.filter.call(sb.querySelectorAll(sel), function (el) {
      return el.offsetParent !== null || el === document.activeElement;
    });
  }

  function trapDrawerTab(e) {
    var items = drawerFocusables();
    if (items.length === 0) return;
    var first = items[0];
    var last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    } else if (items.indexOf(document.activeElement) < 0) {
      e.preventDefault();
      first.focus();
    }
  }

  // The drawer used to lock the page by pinning <body> with `position: fixed`.
  // That also flattened every `position: sticky` element on the page, the
  // HoopsMatic site nav the hoopsmatic.com Worker injects above this tool
  // included, so the nav stopped tracking the top of the viewport for as long
  // as the drawer was open. The lock now sits on the drawer and the backdrop:
  // `overscroll-behavior: contain` on the drawer keeps its scroll to itself and
  // the backdrop swallows the touch. <body> is never repositioned.
  function blockBackdropScroll(e) {
    e.preventDefault();
  }

  function lockBackgroundScroll() {
    var ov = document.getElementById("sidebarOverlay");
    if (ov) ov.addEventListener("touchmove", blockBackdropScroll, { passive: false });
  }

  function unlockBackgroundScroll() {
    var ov = document.getElementById("sidebarOverlay");
    if (ov) ov.removeEventListener("touchmove", blockBackdropScroll);
  }

  function openDrawer(opts) {
    var sb = document.getElementById("sidebar");
    var ov = document.getElementById("sidebarOverlay");
    var burger = document.getElementById("mobileBurger");
    if (!sb || isDrawerOpen()) return;
    var moveFocus = !opts || opts.focus !== false;

    _drawerReturnFocus = document.activeElement;
    sb.classList.add("drawer-open");
    if (ov) ov.classList.add("active");
    if (burger) burger.setAttribute("aria-expanded", "true");
    sb.setAttribute("role", "dialog");
    sb.setAttribute("aria-modal", "true");
    sb.setAttribute("aria-labelledby", "sidebarTitle");
    lockBackgroundScroll();

    if (!moveFocus) return;
    var closeBtn = document.getElementById("drawerCloseBtn");
    var target = closeBtn && closeBtn.offsetParent !== null ? closeBtn : drawerFocusables()[0];
    if (target) target.focus();
  }

  function closeDrawer(opts) {
    var sb = document.getElementById("sidebar");
    var ov = document.getElementById("sidebarOverlay");
    var burger = document.getElementById("mobileBurger");
    if (!sb || !isDrawerOpen()) return;
    var restoreFocus = !opts || opts.restoreFocus !== false;

    sb.classList.remove("drawer-open");
    if (ov) ov.classList.remove("active");
    if (burger) burger.setAttribute("aria-expanded", "false");
    sb.removeAttribute("role");
    sb.removeAttribute("aria-modal");
    sb.removeAttribute("aria-labelledby");
    unlockBackgroundScroll();

    if (restoreFocus) {
      var back = (burger && burger.offsetParent !== null) ? burger : _drawerReturnFocus;
      if (back && typeof back.focus === "function") back.focus();
    }
    _drawerReturnFocus = null;
  }

  /* ============================================
     Injected site nav

     hoopsmatic.com is served through a Cloudflare Worker that injects the
     shared HoopsMatic nav above this page's own markup. That nav pins itself
     to the top of the viewport. This tool's mobile chrome is fixed too, and at
     top:0 it covered the nav outright — burger included — which is why the nav
     read as "not sticky, no burger" on a phone. (The same top:0 bar was on main
     before the mobile-drawer PR, so this predates that work.)

     Measure whatever the host pins above us and publish it as --site-nav-h.
     The stylesheet offsets the fixed "Filters" bar, the drawer and the backdrop
     by it. With no injected nav — a local checkout, GitHub Pages — it is 0 and
     everything sits where it did.
     ============================================ */

  // Direct children of <body> that this page did not put there and that pin
  // themselves to the top of the viewport.
  function measureSiteNavHeight() {
    var bottom = 0;
    var kids = document.body ? document.body.children : [];
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      if (!el.tagName) continue;
      var tag = el.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "LINK" || tag === "NOSCRIPT" || tag === "TEMPLATE") continue;
      // ours
      if (el.id === "loading") continue;
      if (el.classList && (el.classList.contains("sidebar-overlay") ||
                           el.classList.contains("app-layout") ||
                           el.classList.contains("site-footer"))) continue;
      var cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      if (cs.position !== "fixed" && cs.position !== "sticky") continue;
      var top = parseFloat(cs.top);
      if (isNaN(top) || top > 1) continue;   // pinned somewhere else, not our problem
      var r = el.getBoundingClientRect();
      if (r.height > 0 && r.top <= 1 && r.bottom > bottom) bottom = r.bottom;
    }
    return Math.round(bottom);
  }

  function syncSiteNavHeight() {
    document.documentElement.style.setProperty("--site-nav-h", measureSiteNavHeight() + "px");
  }

  function watchSiteNavHeight() {
    syncSiteNavHeight();
    window.addEventListener("resize", syncSiteNavHeight);
    window.addEventListener("orientationchange", syncSiteNavHeight);
    window.addEventListener("load", syncSiteNavHeight);
    // the nav is injected and may hydrate, swap logo or wrap after we first run
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(syncSiteNavHeight);
      if (document.body) ro.observe(document.body);
    }
    if (window.MutationObserver && document.body) {
      new MutationObserver(syncSiteNavHeight).observe(document.body, { childList: true });
    }
    [150, 600, 2000].forEach(function (ms) { setTimeout(syncSiteNavHeight, ms); });
  }

  // The mobile top bar is fixed, so the content below it has to be pushed down
  // by however tall it currently is. That height is not a constant: the
  // breadcrumb trail appears, disappears and wraps to more lines as filters
  // change. Measure it and publish it as --mobile-top-h; the stylesheet falls
  // back to the bare-button height before this first runs and on desktop,
  // where the bar is not fixed at all.
  function syncMobileTopOffset() {
    var bar = document.getElementById("mobileStickyTop");
    if (!bar) return;
    var isFixed = window.getComputedStyle(bar).position === "fixed";
    document.documentElement.style.setProperty(
      "--mobile-top-h", isFixed ? bar.offsetHeight + "px" : ""
    );
  }

  function watchMobileTopOffset() {
    var bar = document.getElementById("mobileStickyTop");
    if (!bar) return;
    syncMobileTopOffset();
    if (window.ResizeObserver) {
      new ResizeObserver(syncMobileTopOffset).observe(bar);
    }
    window.addEventListener("resize", syncMobileTopOffset);
    window.addEventListener("orientationchange", syncMobileTopOffset);
  }

  // "Filters" / "Filters (2)" — count comes from the same tag list the
  // breadcrumb trail is built from, so the two never disagree.
  function updateFilterCount(count) {
    var el = document.getElementById("filterCount");
    var burger = document.getElementById("mobileBurger");
    if (el) el.textContent = count > 0 ? "(" + count + ")" : "";
    if (burger) {
      burger.classList.toggle("has-filters", count > 0);
      burger.setAttribute("aria-label", count > 0 ? "Filters, " + count + " active" : "Filters");
    }
  }

  /* ============================================
     Player name suggestions

     The player filter matches by substring, so "Jabari Smith" is two players
     (Jabari Smith and Jabari Smith Sr) and the results stay a generic table
     with no obvious next step. From two characters the field offers the
     matching players by name, with the seasons they are in the data for and
     the team of their most recent one. Picking a row pins that exact name,
     closes the drawer and renders his season table.

     Wired as the ARIA combobox/listbox pair: the input owns aria-expanded and
     aria-activedescendant, each row is a role="option".
     ============================================ */

  const SUGGEST_MIN_CHARS = 2;
  const SUGGEST_MAX_ROWS = 8;

  // One entry per player: name, the span of seasons in the data, and the team
  // of the latest of them. Built once, off the same records the table renders.
  function buildPlayerIndex() {
    var byName = Object.create(null);
    (DATA.seasons || []).forEach(function (r) {
      var name = r.player;
      if (!name) return;
      var year = seasonYear(r.season);
      var e = byName[name];
      if (!e) {
        byName[name] = {
          name: name,
          lower: name.toLowerCase(),
          firstSeason: r.season, firstYear: year,
          lastSeason: r.season, lastYear: year,
          lastTeam: r.team || ""
        };
        return;
      }
      if (year < e.firstYear) { e.firstYear = year; e.firstSeason = r.season; }
      if (year >= e.lastYear) { e.lastYear = year; e.lastSeason = r.season; e.lastTeam = r.team || e.lastTeam; }
    });
    PLAYER_INDEX = Object.keys(byName).map(function (k) { return byName[k]; });
  }

  // Exact name, then name-start, then any word start, then anywhere. Within a
  // band the more recent player comes first — "Jabari Smith" outranks his
  // father, who last played in 2004-05.
  function suggestScore(entry, query) {
    var i = entry.lower.indexOf(query);
    if (i < 0) return -1;
    if (entry.lower === query) return 0;
    if (i === 0) return 1;
    if (entry.lower.charAt(i - 1) === " " || entry.lower.charAt(i - 1) === "-") return 2;
    return 3;
  }

  function playerSuggestions(query) {
    query = (query || "").toLowerCase().trim();
    if (query.length < SUGGEST_MIN_CHARS) return [];
    var hits = [];
    for (var i = 0; i < PLAYER_INDEX.length; i++) {
      var score = suggestScore(PLAYER_INDEX[i], query);
      if (score >= 0) hits.push({ entry: PLAYER_INDEX[i], score: score });
    }
    hits.sort(function (a, b) {
      if (a.score !== b.score) return a.score - b.score;
      if (a.entry.lastYear !== b.entry.lastYear) return b.entry.lastYear - a.entry.lastYear;
      return a.entry.name.localeCompare(b.entry.name);
    });
    return hits.slice(0, SUGGEST_MAX_ROWS).map(function (h) { return h.entry; });
  }

  function suggestSeasonLabel(entry) {
    return entry.firstSeason === entry.lastSeason
      ? entry.firstSeason
      : entry.firstSeason + "\u2013" + entry.lastSeason;
  }

  // A picked suggestion is a fresh, single-player question: clear everything,
  // open every season, pin the exact name and let renderTable() hand it to the
  // player season table.
  function selectPlayerSuggestion(name) {
    clearFiltersQuiet();

    var seasons = DATA.seasons_list || [];
    var asc = seasons.slice().reverse();
    document.getElementById("seasonFrom").value = asc[0] || "";
    document.getElementById("seasonTo").value = seasons[0] || "";

    document.getElementById("playerSearch").value = name;
    _exactPlayer = name.toLowerCase();

    // one row per season is the point of the player table
    var combineEl = document.getElementById("combineToggle");
    if (combineEl) combineEl.checked = false;
    sortCol = "season";
    sortDir = "desc";

    applyFilters();
    closeDrawer();
    scrollToTop();
  }

  function setupPlayerSuggest() {
    var input = document.getElementById("playerSearch");
    var list = document.getElementById("playerDropdown");
    var status = document.getElementById("playerSuggestStatus");
    if (!input || !list) return;
    var current = [];       // entries currently rendered
    var highlighted = -1;

    function close() {
      list.classList.remove("open");
      list.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      current = [];
      highlighted = -1;
    }

    function setHighlight(next) {
      highlighted = next;
      var rows = list.querySelectorAll(".suggest-item");
      for (var i = 0; i < rows.length; i++) {
        var on = i === highlighted;
        rows[i].classList.toggle("highlighted", on);
        rows[i].setAttribute("aria-selected", on ? "true" : "false");
      }
      if (highlighted >= 0 && rows[highlighted]) {
        input.setAttribute("aria-activedescendant", rows[highlighted].id);
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    }

    function render(entries) {
      current = entries;
      highlighted = -1;
      list.innerHTML = "";
      entries.forEach(function (entry, i) {
        var row = document.createElement("div");
        row.className = "suggest-item";
        row.id = "playerSuggest-" + i;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");

        var main = document.createElement("span");
        main.className = "suggest-main";
        var nameEl = document.createElement("span");
        nameEl.className = "suggest-name";
        nameEl.textContent = entry.name;
        var metaEl = document.createElement("span");
        metaEl.className = "suggest-meta";
        metaEl.textContent = suggestSeasonLabel(entry);
        main.appendChild(nameEl);
        main.appendChild(metaEl);
        row.appendChild(main);

        if (entry.lastTeam) {
          var teamEl = document.createElement("span");
          teamEl.className = "suggest-team";
          teamEl.textContent = entry.lastTeam;
          row.appendChild(teamEl);
        }

        // mousedown, not click: it lands before the input's blur, so the row is
        // still there when the finger lifts
        row.addEventListener("mousedown", function (e) {
          e.preventDefault();
          close();
          selectPlayerSuggestion(entry.name);
        });
        list.appendChild(row);
      });
      list.classList.add("open");
      input.setAttribute("aria-expanded", "true");
      if (status) {
        status.textContent = entries.length === 1
          ? "1 player matches"
          : entries.length + " players match";
      }
    }

    input.addEventListener("input", function () {
      // typing again reopens the substring search
      _exactPlayer = null;
      var entries = playerSuggestions(input.value);
      if (entries.length === 0) { close(); return; }
      render(entries);
    });

    input.addEventListener("focus", function () {
      if (input.value.trim().length >= SUGGEST_MIN_CHARS && !list.classList.contains("open")) {
        var entries = playerSuggestions(input.value);
        if (entries.length > 0) render(entries);
      }
    });

    input.addEventListener("keydown", function (e) {
      var open = list.classList.contains("open") && current.length > 0;

      if (e.key === "ArrowDown" && open) {
        e.preventDefault();
        setHighlight(highlighted < current.length - 1 ? highlighted + 1 : 0);
        return;
      }
      if (e.key === "ArrowUp" && open) {
        e.preventDefault();
        setHighlight(highlighted > 0 ? highlighted - 1 : current.length - 1);
        return;
      }
      if (e.key === "Escape") {
        // Escape closes the suggestion list first; the drawer's own Escape
        // handler on document only gets it once the list is already shut.
        if (open) { e.preventDefault(); e.stopPropagation(); close(); }
        return;
      }
      if (e.key !== "Enter") return;

      // Enter on a highlighted row takes that row.
      if (open && highlighted >= 0) {
        e.preventDefault();
        var picked = current[highlighted];
        close();
        selectPlayerSuggestion(picked.name);
        return;
      }
      // Enter on text that names exactly one player takes that player.
      var typed = input.value.toLowerCase().trim();
      var exact = PLAYER_INDEX.filter(function (p) { return p.lower === typed; });
      if (exact.length === 1) {
        e.preventDefault();
        close();
        selectPlayerSuggestion(exact[0].name);
        return;
      }
      // Anything else keeps the old behaviour: filter on what was typed.
      e.preventDefault();
      close();
      applyFilters();
    });

    input.addEventListener("blur", function () {
      setTimeout(close, 150);
    });
  }

  // ---- Presets ----
  // ---- Rotating Presets System ----
  // Team full names for labels
  var TEAM_NAMES = {
    ATL:"Atlanta Hawks",BKN:"Brooklyn Nets",BOS:"Boston Celtics",CHA:"Charlotte Hornets",
    CHI:"Chicago Bulls",CLE:"Cleveland Cavaliers",DAL:"Dallas Mavericks",DEN:"Denver Nuggets",
    DET:"Detroit Pistons",GSW:"Golden State Warriors",HOU:"Houston Rockets",
    IND:"Indiana Pacers",LAC:"Los Angeles Clippers",LAL:"Los Angeles Lakers",
    MEM:"Memphis Grizzlies",MIA:"Miami Heat",MIL:"Milwaukee Bucks",
    MIN:"Minnesota Timberwolves",NOP:"New Orleans Pelicans",NYK:"New York Knicks",
    OKC:"Oklahoma City Thunder",ORL:"Orlando Magic",PHI:"Philadelphia 76ers",
    PHX:"Phoenix Suns",POR:"Portland Trail Blazers",SAC:"Sacramento Kings",
    SAS:"San Antonio Spurs",TOR:"Toronto Raptors",UTA:"Utah Jazz",WAS:"Washington Wizards"
  };

  function buildAllPresets() {
    var P = [];

    // --- By College (top 30) ---
    ["Kentucky","Duke","North Carolina","UCLA","Arizona","Kansas","Michigan",
     "Georgia Tech","Connecticut","Michigan St","Florida","Texas","LSU","Syracuse",
     "Alabama","Arkansas","Georgetown","Villanova","Maryland","USC","Wake Forest",
     "Indiana","Washington","Memphis","Florida St","UNLV","Ohio St","Stanford",
     "Virginia","Gonzaga"].forEach(function(c) {
      P.push({label: c + " Alumni Salaries", f:{college:c}, sort:"salary", dir:"desc", allSeasons:true});
    });

    // --- International Clubs ---
    ["Barcelona","Real Madrid","Partizan","Mega Basket","Baskonia","Anadolu Efes",
     "Olimpia Milano","Fenerbahce","Maccabi Tel Aviv","ASVEL","Cibona","Union Olimpija",
     "Pau Orthez","Split"].forEach(function(c) {
      P.push({label: c + " Alumni Salaries", f:{college:c}, sort:"salary", dir:"desc", allSeasons:true});
    });

    // --- By Nationality (top 20) ---
    [["Canada","Canadian"],["France","French"],["Australia","Australian"],
     ["Serbia","Serbian"],["Nigeria","Nigerian"],["Germany","German"],
     ["Spain","Spanish"],["Croatia","Croatian"],["Turkey","Turkish"],
     ["Brazil","Brazilian"],["Lithuania","Lithuanian"],["Slovenia","Slovenian"],
     ["Great Britain","British"],["Dominican Republic","Dominican"],
     ["Argentina","Argentinian"],["Greece","Greek"],["Cameroon","Cameroonian"],
     ["Japan","Japanese"],["Italy","Italian"],["China","Chinese"]].forEach(function(pair) {
      P.push({label: "Highest-Paid " + pair[1] + " Players", f:{nationality:pair[0]}, sort:"salary", dir:"desc", allSeasons:true});
    });

    // --- By Team (all 30, all-time) ---
    Object.keys(TEAM_NAMES).forEach(function(tm) {
      P.push({label: TEAM_NAMES[tm] + " All-Time Salaries", f:{team:tm}, sort:"salary", dir:"desc", allSeasons:true});
    });

    // --- By Season ---
    // Lead with the season the tool opens on, then a fixed historical spread.
    var seasonPresets = DEFAULT_SEASON ? [DEFAULT_SEASON] : [];
    ["2025-26","2024-25","2023-24","2022-23","2020-21","2015-16","2010-11",
     "2005-06","2000-01","1995-96","1990-91"].forEach(function(s) {
      if (seasonPresets.indexOf(s) < 0 && (DATA.seasons_list || []).indexOf(s) >= 0) seasonPresets.push(s);
    });
    seasonPresets.forEach(function(s) {
      P.push({label: "Highest-Paid NBA Players in " + s, f:{seasonFrom:s, seasonTo:s}, sort:"salary", dir:"desc"});
    });

    // --- By Award ---
    P.push({label: "NBA MVP Award Winner Salaries", f:{awards:["Most Valuable Player"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Defensive Player of the Year Salaries", f:{awards:["Defensive Player of the Year"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "NBA All-Star Salaries", f:{awards:["All-Star"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "NBA Champions' Paychecks", f:{awards:["NBA Champion"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "All-NBA Team Salaries", f:{awards:["All-NBA"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Most Improved Player Award Salaries", f:{awards:["Most Improved Player"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Rookie of the Year Award Salaries", f:{awards:["Rookie of the Year"]}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Sixth Man of the Year Award Salaries", f:{awards:["Sixth Man of the Year"]}, sort:"salary", dir:"desc", allSeasons:true});

    // --- By Draft ---
    P.push({label: "#1 Overall Draft Pick Salaries", f:{draftMin:"1", draftMax:"1"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Top 3 Draft Picks' Salaries", f:{draftMin:"1", draftMax:"3"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Top 5 Draft Picks' Salaries", f:{draftMin:"1", draftMax:"5"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "NBA Lottery Pick Salaries", f:{draftMin:"1", draftMax:"14"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Highest-Paid Second-Round Picks", f:{draftMin:"31", draftMax:"60", salaryMin:"10000000"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Highest-Paid Undrafted Players", f:{undrafted:true}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Late First-Round Picks Scoring 15+ PPG", f:{draftMin:"20", draftMax:"30", ppgMin:"15"}, sort:"ppg", dir:"desc", allSeasons:true});
    // Famous draft classes, led by the most recent class present in the data
    var latestDraft = 0;
    (DATA.seasons || []).forEach(function(r) {
      if (r.draft_year && r.draft_year > latestDraft) latestDraft = r.draft_year;
    });
    var draftPresets = latestDraft ? [String(latestDraft)] : [];
    ["2003","2018","1996","2024","2023","2022","2020","2015","2009","1984","2011"].forEach(function(yr) {
      if (draftPresets.indexOf(yr) < 0) draftPresets.push(yr);
    });
    draftPresets.forEach(function(yr) {
      P.push({label: "NBA " + yr + " Draft Class Salaries", f:{draftYearMin:yr, draftYearMax:yr}, sort:"salary", dir:"desc", allSeasons:true});
    });

    // --- Career Earnings ---
    P.push({label: "$500M Career Earnings Club", f:{earningsMin:"500000000"}, sort:"career_earnings", dir:"desc"});
    P.push({label: "$300M Career Earnings Club", f:{earningsMin:"300000000"}, sort:"career_earnings", dir:"desc"});
    P.push({label: "$200M Career Earnings Club", f:{earningsMin:"200000000"}, sort:"career_earnings", dir:"desc"});
    P.push({label: "$100M Career Earnings Club", f:{earningsMin:"100000000"}, sort:"career_earnings", dir:"desc"});

    // --- Salary Thresholds ---
    P.push({label: "Players Making $50M+ Per Season", f:{salaryMin:"50000000"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Players Making $40M+ Per Season", f:{salaryMin:"40000000"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Players Making $30M+ Per Season", f:{salaryMin:"30000000"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Under-$2M Players Scoring 15+ PPG", f:{salaryMax:"2000000", ppgMin:"15", gpMin:"40"}, sort:"ppg", dir:"desc"});

    // --- By Age ---
    P.push({label: "Teenage NBA Players' Salaries", f:{ageMin:"18", ageMax:"19"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Highest-Paid Under-22 NBA Players", f:{ageMax:"21"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Highest-Paid NBA Players 35 and Older", f:{ageMin:"35"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "Highest-Paid NBA Veterans Age 38+", f:{ageMin:"38"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "NBA Players Age 40+ Salaries", f:{ageMin:"40"}, sort:"salary", dir:"desc", allSeasons:true});

    // --- By Position ---
    P.push({label: "Highest-Paid NBA Guards", f:{positions:["G"]}, sort:"salary", dir:"desc"});
    P.push({label: "Highest-Paid NBA Forwards", f:{positions:["F"]}, sort:"salary", dir:"desc"});
    P.push({label: "Highest-Paid NBA Centers", f:{positions:["C"]}, sort:"salary", dir:"desc"});

    // --- By Stat ---
    P.push({label: "25+ PPG Scorers' Salaries", f:{ppgMin:"25"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "20+ PPG Scorers' Salaries", f:{ppgMin:"20"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "10+ RPG Rebounders' Salaries", f:{rpgMin:"10"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "10+ APG Playmakers' Salaries", f:{apgMin:"10"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "50%+ FG Shooters' Salaries", f:{fgPctMin:"0.50", gpMin:"40"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "40%+ Three-Point Shooters' Salaries", f:{tpPctMin:"0.40", gpMin:"40"}, sort:"salary", dir:"desc", allSeasons:true});
    P.push({label: "90%+ Free Throw Shooters' Salaries", f:{ftPctMin:"0.90", gpMin:"40"}, sort:"salary", dir:"desc", allSeasons:true});

    // --- Value/Contract ---
    P.push({label: "Best Value NBA Contracts (Cost Per Point)", f:{gpMin:"50"}, sort:"cost_per_point", dir:"asc", showCols:["cost_per_point"]});
    P.push({label: "Underpaid Stars: 20+ PPG on Less Than 15% of Cap", f:{ppgMin:"20", capPctMax:"15"}, sort:"salary_cap_pct", dir:"asc"});
    P.push({label: "Rookie-Scale Contract Salaries (Top 30 Picks)", f:{draftMin:"1", draftMax:"30", expMin:"0", expMax:"3"}, sort:"salary", dir:"desc"});

    // --- Star Teammates ---
    [["Kobe Bryant","Kobe's"],["LeBron James","LeBron's"],["Stephen Curry","Curry's"],
     ["Kevin Durant","Durant's"],["Michael Jordan","Jordan's"],["Tim Duncan","Duncan's"],
     ["Dirk Nowitzki","Dirk's"],["Shaquille O'Neal","Shaq's"],["Dwyane Wade","Wade's"],
     ["Kevin Garnett","Garnett's"],["Giannis Antetokounmpo","Giannis'"],["Nikola Jokic","Jokic's"],
     ["Luka Doncic","Luka's"],["Allen Iverson","Iverson's"],["Vince Carter","Vince Carter's"]].forEach(function(pair) {
      P.push({label: pair[1] + " Teammates' Salaries", teammate: pair[0], sort:"salary", dir:"desc"});
    });

    return P;
  }

  var ALL_PRESETS = null;

  function populatePresets() {
    if (!ALL_PRESETS) ALL_PRESETS = buildAllPresets();
    var bar = document.getElementById("presetsBar");
    // Remove old preset buttons (keep shuffle btn)
    bar.querySelectorAll(".preset-btn").forEach(function(b) { b.remove(); });

    // Pick 5 random presets
    var shuffled = ALL_PRESETS.slice();
    for (var i = shuffled.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var temp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = temp;
    }
    var picks = shuffled.slice(0, 4);

    picks.forEach(function(preset) {
      var btn = document.createElement("button");
      btn.className = "preset-btn";
      btn.textContent = preset.label;
      btn.addEventListener("click", function() {
        var wasActive = btn.classList.contains("active");
        bar.querySelectorAll(".preset-btn").forEach(function(b) { b.classList.remove("active"); });
        if (wasActive) {
          activePreset = null;
          clearFilters();
        } else {
          activePreset = preset;
          btn.classList.add("active");
          applyPreset(preset);
        }
      });
      bar.insertBefore(btn, document.getElementById("shufflePresetsBtn"));
    });
  }

  function applyPreset(preset) {
    clearFiltersQuiet();
    var fl = preset.f || {};

    // Open all seasons if specified
    if (preset.allSeasons) {
      var seasons = DATA.seasons_list || [];
      var asc = seasons.slice().reverse();
      document.getElementById("seasonFrom").value = asc[0] || "";
      document.getElementById("seasonTo").value = DEFAULT_SEASON;
    }

    // Teammate filter
    if (preset.teammate) {
      var starName = preset.teammate;
      _teammateLabel = starName;
      _teammateExclude = starName;
      var starSeasons = [];
      DATA.seasons.forEach(function(r) {
        if (r.player === starName) starSeasons.push(r.team + "|" + r.season);
      });
      _teammateFilter = new Set(starSeasons);
      // Open all seasons for teammate search
      var seasons = DATA.seasons_list || [];
      var asc = seasons.slice().reverse();
      document.getElementById("seasonFrom").value = asc[0] || "";
      document.getElementById("seasonTo").value = DEFAULT_SEASON;
    }

    // Map filter keys to UI elements
    var inputMap = {
      salaryMin:"salaryMin", salaryMax:"salaryMax",
      capPctMin:"capPctMin", capPctMax:"capPctMax",
      cppMin:"cppMin", cppMax:"cppMax",
      cpgMin:"cpgMin", cpgMax:"cpgMax",
      earningsMin:"earningsMin", earningsMax:"earningsMax",
      ppgMin:"ppgMin", ppgMax:"ppgMax",
      rpgMin:"rpgMin", rpgMax:"rpgMax",
      apgMin:"apgMin", apgMax:"apgMax",
      fgPctMin:"fgPctMin", fgPctMax:"fgPctMax",
      tpPctMin:"tpPctMin", tpPctMax:"tpPctMax",
      ftPctMin:"ftPctMin", ftPctMax:"ftPctMax",
      gpMin:"gpMin", gpMax:"gpMax",
      ageMin:"ageMin", ageMax:"ageMax",
      expMin:"expMin", expMax:"expMax",
      draftMin:"draftMin", draftMax:"draftMax",
      draftYearMin:"draftYearMin", draftYearMax:"draftYearMax"
    };
    Object.keys(inputMap).forEach(function(key) {
      if (fl[key] != null) {
        var el = document.getElementById(inputMap[key]);
        if (el) el.value = fl[key];
      }
    });

    // Select elements
    if (fl.college) document.getElementById("collegeFilter").value = fl.college;
    if (fl.nationality) document.getElementById("nationality").value = fl.nationality;
    if (fl.team) document.getElementById("teamFilter").value = fl.team;
    if (fl.leagueRank) document.getElementById("leagueRank").value = fl.leagueRank;
    if (fl.seasonFrom) document.getElementById("seasonFrom").value = fl.seasonFrom;
    if (fl.seasonTo) document.getElementById("seasonTo").value = fl.seasonTo;

    // Position chips
    if (fl.positions) {
      fl.positions.forEach(function(pos) {
        document.querySelectorAll("#positionFilter .filter-chip").forEach(function(c) {
          if (c.dataset.value === pos) c.classList.add("active");
        });
      });
    }

    // Award chips
    if (fl.awards) {
      fl.awards.forEach(function(a) {
        document.querySelectorAll("#awardsFilter .filter-chip").forEach(function(c) {
          if (c.dataset.value === a) c.classList.add("active");
        });
      });
    }

    if (fl.hasAnyAward) document.getElementById("hasAnyAward").checked = true;

    // Undrafted: filter by draft_pick being null (we need a special flag)
    // We'll handle undrafted with a special _undraftedFilter
    if (fl.undrafted) {
      _undraftedFilter = true;
    }

    // Sort and visible columns
    sortCol = preset.sort || "salary";
    sortDir = preset.dir || "desc";
    if (preset.showCols) {
      preset.showCols.forEach(function(col) {
        visibleCols[col] = true;
      });
      buildColumnToggles();
    }

    applyFilters();
  }

  // ---- Filter Logic ----
  function getFilterState() {
    var selectedPositions = [];
    document.querySelectorAll("#positionFilter .filter-chip.active").forEach(function (c) {
      selectedPositions.push(c.dataset.value);
    });

    var selectedAwards = [];
    document.querySelectorAll("#awardsFilter .filter-chip.active").forEach(function (c) {
      selectedAwards.push(c.dataset.value);
    });

    return {
      seasonFrom: document.getElementById("seasonFrom").value,
      seasonTo: document.getElementById("seasonTo").value,
      salaryMin: parseMoney(document.getElementById("salaryMin").value),
      salaryMax: parseMoney(document.getElementById("salaryMax").value),
      capPctMin: parseNum(document.getElementById("capPctMin").value),
      capPctMax: parseNum(document.getElementById("capPctMax").value),
      leagueRank: parseNum(document.getElementById("leagueRank").value),
      cppMin: parseMoney(document.getElementById("cppMin").value),
      cppMax: parseMoney(document.getElementById("cppMax").value),
      cpgMin: parseMoney(document.getElementById("cpgMin").value),
      cpgMax: parseMoney(document.getElementById("cpgMax").value),
      earningsMin: parseMoney(document.getElementById("earningsMin").value),
      earningsMax: parseMoney(document.getElementById("earningsMax").value),
      playerSearch: document.getElementById("playerSearch").value.trim().toLowerCase(),
      positions: selectedPositions,
      ageMin: parseNum(document.getElementById("ageMin").value),
      ageMax: parseNum(document.getElementById("ageMax").value),
      expMin: parseNum(document.getElementById("expMin").value),
      expMax: parseNum(document.getElementById("expMax").value),
      draftMin: parseNum(document.getElementById("draftMin").value),
      draftMax: parseNum(document.getElementById("draftMax").value),
      draftYearMin: parseNum(document.getElementById("draftYearMin").value),
      draftYearMax: parseNum(document.getElementById("draftYearMax").value),
      nationality: document.getElementById("nationality").value,
      college: document.getElementById("collegeFilter").value,
      team: document.getElementById("teamFilter").value,
      ppgMin: parseNum(document.getElementById("ppgMin").value),
      ppgMax: parseNum(document.getElementById("ppgMax").value),
      rpgMin: parseNum(document.getElementById("rpgMin").value),
      rpgMax: parseNum(document.getElementById("rpgMax").value),
      apgMin: parseNum(document.getElementById("apgMin").value),
      apgMax: parseNum(document.getElementById("apgMax").value),
      fgPctMin: parseNum(document.getElementById("fgPctMin").value),
      fgPctMax: parseNum(document.getElementById("fgPctMax").value),
      tpPctMin: parseNum(document.getElementById("tpPctMin").value),
      tpPctMax: parseNum(document.getElementById("tpPctMax").value),
      ftPctMin: parseNum(document.getElementById("ftPctMin").value),
      ftPctMax: parseNum(document.getElementById("ftPctMax").value),
      gpMin: parseNum(document.getElementById("gpMin").value),
      gpMax: parseNum(document.getElementById("gpMax").value),
      awards: selectedAwards,
      hasAnyAward: document.getElementById("hasAnyAward").checked,
    };
  }

  function matchesFilter(record, f) {
    // Season range
    var rYear = seasonYear(record.season);
    var fromYear = seasonYear(f.seasonFrom);
    var toYear = seasonYear(f.seasonTo);
    if (fromYear && rYear < fromYear) return false;
    if (toYear && rYear > toYear) return false;

    // Teammate filter (from preset)
    if (_teammateFilter && !_teammateFilter.has(record.team + "|" + record.season)) return false;
    if (_teammateExclude && record.player === _teammateExclude) return false;

    // Salary
    if (f.salaryMin != null && (record.salary == null || record.salary < f.salaryMin)) return false;
    if (f.salaryMax != null && (record.salary == null || record.salary > f.salaryMax)) return false;

    // Cap %
    if (f.capPctMin != null && (record.salary_cap_pct == null || record.salary_cap_pct < f.capPctMin)) return false;
    if (f.capPctMax != null && (record.salary_cap_pct == null || record.salary_cap_pct > f.capPctMax)) return false;

    // League rank (top N from select, or exact from cell click)
    if (_exactLeagueRank != null && record.salary_rank_league !== _exactLeagueRank) return false;
    if (_exactLeagueRank == null && f.leagueRank != null && (record.salary_rank_league == null || record.salary_rank_league > f.leagueRank)) return false;

    // Cost per point
    if (f.cppMin != null && (record.cost_per_point == null || record.cost_per_point < f.cppMin)) return false;
    if (f.cppMax != null && (record.cost_per_point == null || record.cost_per_point > f.cppMax)) return false;

    // Cost per game
    if (f.cpgMin != null && (record.cost_per_game == null || record.cost_per_game < f.cpgMin)) return false;
    if (f.cpgMax != null && (record.cost_per_game == null || record.cost_per_game > f.cpgMax)) return false;

    // Career earnings
    if (f.earningsMin != null && (record.career_earnings == null || record.career_earnings < f.earningsMin)) return false;
    if (f.earningsMax != null && (record.career_earnings == null || record.career_earnings > f.earningsMax)) return false;

    // Player search
    // A suggestion pick names one player, so it matches on the whole name.
    // Typing keeps the substring match: "smith" is still every Smith.
    if (_exactPlayer) {
      if (record.player.toLowerCase() !== _exactPlayer) return false;
    } else if (f.playerSearch && record.player.toLowerCase().indexOf(f.playerSearch) < 0) {
      return false;
    }

    // Position (exact match from cell click, or substring from sidebar chips)
    if (_exactPos) {
      if (record.pos !== _exactPos) return false;
    } else if (f.positions.length > 0 && record.pos) {
      var posMatch = false;
      for (var i = 0; i < f.positions.length; i++) {
        if (record.pos.indexOf(f.positions[i]) >= 0) { posMatch = true; break; }
      }
      if (!posMatch) return false;
    } else if (f.positions.length > 0 && !record.pos) {
      return false;
    }

    // Age
    if (f.ageMin != null && (record.age == null || record.age < f.ageMin)) return false;
    if (f.ageMax != null && (record.age == null || record.age > f.ageMax)) return false;

    // Experience
    if (f.expMin != null && (record.years_exp == null || record.years_exp < f.expMin)) return false;
    if (f.expMax != null && (record.years_exp == null || record.years_exp > f.expMax)) return false;

    // Draft pick
    if (f.draftMin != null && (record.draft_pick == null || record.draft_pick < f.draftMin)) return false;
    if (f.draftMax != null && (record.draft_pick == null || record.draft_pick > f.draftMax)) return false;

    // Undrafted filter
    // Undrafted is what bio.csv says (PICK UND, carried as record.undrafted)
    // and nothing else. No draft year and no pick means nobody has recorded
    // his draft, not that he went undrafted. A year with no numbered pick and
    // no flag is a territorial or supplemental-draft pick: drafted.
    if (_undraftedFilter && !record.undrafted) return false;

    // Draft year
    if (f.draftYearMin != null && (record.draft_year == null || record.draft_year < f.draftYearMin)) return false;
    if (f.draftYearMax != null && (record.draft_year == null || record.draft_year > f.draftYearMax)) return false;

    // Nationality
    if (f.nationality && record.nationality !== f.nationality) return false;

    // College/Club
    if (f.college && record.college !== f.college) return false;

    // Team (support multi-team records with team_salaries)
    if (f.team) {
      if (record.team === f.team) {
        // Exact match — single-team record
      } else if (record.team_salaries && record.team_salaries[f.team] != null) {
        // Multi-team record: override salary to team-specific amount
        record._display_salary = record.team_salaries[f.team];
        record._display_team = f.team;
      } else if (record.team && record.team.indexOf(f.team) >= 0) {
        // Comma-separated team list match without team_salaries breakdown
      } else {
        return false;
      }
    } else {
      // No team filter: clear any overrides
      delete record._display_salary;
      delete record._display_team;
    }

    // Stats
    if (f.ppgMin != null && (record.ppg == null || record.ppg < f.ppgMin)) return false;
    if (f.ppgMax != null && (record.ppg == null || record.ppg > f.ppgMax)) return false;
    if (f.rpgMin != null && (record.rpg == null || record.rpg < f.rpgMin)) return false;
    if (f.rpgMax != null && (record.rpg == null || record.rpg > f.rpgMax)) return false;
    if (f.apgMin != null && (record.apg == null || record.apg < f.apgMin)) return false;
    if (f.apgMax != null && (record.apg == null || record.apg > f.apgMax)) return false;
    if (f.fgPctMin != null && (record.fg_pct == null || record.fg_pct < f.fgPctMin)) return false;
    if (f.fgPctMax != null && (record.fg_pct == null || record.fg_pct > f.fgPctMax)) return false;
    if (f.tpPctMin != null && (record.tp_pct == null || record.tp_pct < f.tpPctMin)) return false;
    if (f.tpPctMax != null && (record.tp_pct == null || record.tp_pct > f.tpPctMax)) return false;
    if (f.ftPctMin != null && (record.ft_pct == null || record.ft_pct < f.ftPctMin)) return false;
    if (f.ftPctMax != null && (record.ft_pct == null || record.ft_pct > f.ftPctMax)) return false;
    if (f.gpMin != null && (record.gp == null || record.gp < f.gpMin)) return false;
    if (f.gpMax != null && (record.gp == null || record.gp > f.gpMax)) return false;

    // Awards (case-insensitive substring match, check each award individually)
    if (f.awards.length > 0) {
      if (!record.awards || record.awards.length === 0) return false;
      var anyMatch = false;
      for (var j = 0; j < f.awards.length; j++) {
        var chipLower = f.awards[j].toLowerCase();
        for (var k = 0; k < record.awards.length; k++) {
          if (record.awards[k].toLowerCase().indexOf(chipLower) >= 0) {
            anyMatch = true; break;
          }
        }
        if (anyMatch) break;
      }
      if (!anyMatch) return false;
    }

    if (f.hasAnyAward && (!record.awards || record.awards.length === 0)) return false;

    return true;
  }

  // ---- Multi-Season Combine ----
  var AWARD_PRIORITY = [
    "Most Valuable Player",
    "Finals Most Valuable Player",
    "All-NBA First Team",
    "All-NBA Second Team",
    "All-NBA Third Team",
    "All-Star",
    "Defensive Player of the Year",
    "Most Improved Player",
    "Rookie of the Year",
    "Sixth Man of the Year",
    "NBA Champion"
  ];

  /**
   * Career totals used to print one award and drop the rest. Now every award
   * is kept, deduplicated, with how many times it was won.
   *
   * Order: the priority list above first, then whatever is left by how often
   * it was won, then alphabetically, so two runs of the same data agree.
   *
   * @returns {{names: Array, counts: Object}}
   */
  function summarizeAwards(awards) {
    if (!awards || awards.length === 0) return { names: [], counts: {} };
    var counts = {};
    awards.forEach(function (a) { counts[a] = (counts[a] || 0) + 1; });
    var names = Object.keys(counts).sort(function (a, b) {
      var pa = AWARD_PRIORITY.indexOf(a), pb = AWARD_PRIORITY.indexOf(b);
      if (pa < 0) pa = 999;
      if (pb < 0) pb = 999;
      if (pa !== pb) return pa - pb;
      if (counts[b] !== counts[a]) return counts[b] - counts[a];
      return a < b ? -1 : (a > b ? 1 : 0);
    });
    return { names: names, counts: counts };
  }

  // Format season list: consecutive runs use "to", gaps use commas
  // e.g. ["2019-20","2020-21","2021-22"] => "2019-20 to 2021-22"
  // e.g. ["2019-20","2024-25","2025-26"] => "2019-20, 2024-25 to 2025-26"
  function formatSeasonRange(seasons) {
    if (seasons.length <= 1) return seasons[0] || "";
    var years = seasons.map(function(s) { return seasonYear(s); });
    var runs = [];
    var runStart = 0;
    for (var i = 1; i <= years.length; i++) {
      if (i < years.length && years[i] === years[i - 1] + 1) continue;
      // End of a run: runStart..i-1
      if (i - 1 === runStart) {
        runs.push(seasons[runStart]);
      } else {
        runs.push(seasons[runStart] + " to " + seasons[i - 1]);
      }
      runStart = i;
    }
    return runs.join(", ");
  }

  function combineByPlayer(records) {
    var groups = {};
    var order = [];
    records.forEach(function (r) {
      var key = r.player.toLowerCase();
      if (!groups[key]) {
        groups[key] = [];
        order.push(key);
      }
      groups[key].push(r);
    });

    var combined = [];
    order.forEach(function (key) {
      var recs = groups[key];
      // Sort by season year (newest first)
      recs.sort(function (a, b) { return seasonYear(b.season) - seasonYear(a.season); });
      var latest = recs[0];
      var earliest = recs[recs.length - 1];

      var totalSalary = 0;
      var totalGP = 0;
      var totalPTS = 0, totalREB = 0, totalAST = 0, totalSTL = 0, totalBLK = 0;
      var wFG = 0, wTP = 0, wFT = 0;
      var capSum = 0, capCount = 0;
      // every occurrence, not a deduplicated set: the badges carry a count
      var allAwards = [];

      recs.forEach(function (r) {
        if (r.salary) totalSalary += r.salary;
        var gp = r.gp || 0;
        totalGP += gp;
        // Use raw totals for accurate combined averages
        if (r.pts != null) totalPTS += r.pts;
        if (r.reb != null) totalREB += r.reb;
        if (r.ast != null) totalAST += r.ast;
        if (r.stl != null) totalSTL += r.stl;
        if (r.blk != null) totalBLK += r.blk;
        if (gp > 0) {
          if (r.fg_pct != null) wFG += r.fg_pct * gp;
          if (r.tp_pct != null) wTP += r.tp_pct * gp;
          if (r.ft_pct != null) wFT += r.ft_pct * gp;
        }
        if (r.salary_cap_pct != null) { capSum += r.salary_cap_pct; capCount++; }
        if (r.awards) {
          r.awards.forEach(function (a) { allAwards.push(a); });
        }
      });

      var awardSummary = summarizeAwards(allAwards);

      // Age range: earliest age to latest age
      var ageDisplay = latest.age;
      if (recs.length > 1 && earliest.age != null && latest.age != null && earliest.age !== latest.age) {
        ageDisplay = earliest.age + "-" + latest.age;
      }

      combined.push({
        player: latest.player,
        season: recs.length === 1 ? latest.season : formatSeasonRange(recs.map(function(r){ return r.season; }).reverse()),
        _seasonYear: seasonYear(latest.season),
        _numSeasons: recs.length,
        _combined: true,
        team: latest.team,
        age: ageDisplay,
        salary: totalSalary || null,
        salary_cap_pct: capCount > 0 ? Math.round(capSum / capCount * 10) / 10 : null,
        salary_rank_league: null,
        years_exp: latest.years_exp,
        gp: totalGP || null,
        pts: totalPTS || null,
        reb: totalREB || null,
        ast: totalAST || null,
        stl: totalSTL || null,
        blk: totalBLK || null,
        ppg: totalGP > 0 ? Math.round(totalPTS / totalGP * 10) / 10 : null,
        rpg: totalGP > 0 ? Math.round(totalREB / totalGP * 10) / 10 : null,
        apg: totalGP > 0 ? Math.round(totalAST / totalGP * 10) / 10 : null,
        spg: totalGP > 0 ? Math.round(totalSTL / totalGP * 10) / 10 : null,
        bpg: totalGP > 0 ? Math.round(totalBLK / totalGP * 10) / 10 : null,
        fg_pct: totalGP > 0 ? Math.round(wFG / totalGP * 1000) / 1000 : null,
        tp_pct: totalGP > 0 ? Math.round(wTP / totalGP * 1000) / 1000 : null,
        ft_pct: totalGP > 0 ? Math.round(wFT / totalGP * 1000) / 1000 : null,
        cost_per_point: totalPTS > 0 ? Math.round(totalSalary / totalPTS) : null,
        cost_per_game: totalGP > 0 ? Math.round(totalSalary / totalGP) : null,
        career_earnings: latest.career_earnings,
        awards: awardSummary.names,
        award_counts: awardSummary.counts,
        pos: latest.pos,
        nationality: latest.nationality,
        college: latest.college,
        draft_year: latest.draft_year,
        draft_pick: latest.draft_pick,
        undrafted: latest.undrafted,
      });
    });

    return combined;
  }

  // ---- filter -> its own page ----
  //
  // A filter that names one college, country, draft class, pick or position
  // has a page of its own. The chip keeps filtering; the link beside it goes
  // to the page. Anything with no page, or a range covering more than one
  // value, shows nothing.
  var FILTER_PAGE_LINKS = [
    { id: "collegePageLink", family: "college" },
    { id: "countryPageLink", family: "country" },
    { id: "pickPageLink", family: "pick" },
    { id: "draftPageLink", family: "draft" },
    { id: "positionPageLink", family: "position" },
  ];

  function filterPageValues(f) {
    var picked = {
      college: f.college || null,
      country: f.nationality || null,
      pick: null,
      draft: null,
      position: f.positions.length === 1 ? f.positions[0] : null,
    };
    if (f.draftMin != null && f.draftMin === f.draftMax) picked.pick = String(f.draftMin);
    if (f.draftYearMin != null && f.draftYearMin === f.draftYearMax) {
      picked.draft = String(f.draftYearMin);
    }
    return picked;
  }

  var POSITION_PAGE_LABELS = { G: "Guards", F: "Forwards", C: "Centers" };

  function syncFilterPageLinks(f) {
    var pages = window.HoopsMaticPlayerPages;
    var picked = filterPageValues(f);
    FILTER_PAGE_LINKS.forEach(function (spec) {
      var el = document.getElementById(spec.id);
      if (!el) return;
      var value = picked[spec.family];
      var url = (pages && typeof pages.cohortUrl === "function" && value)
        ? pages.cohortUrl(spec.family, value) : null;
      if (!url) {
        el.hidden = true;
        el.removeAttribute("href");
        return;
      }
      var label = value;
      if (spec.family === "position") label = POSITION_PAGE_LABELS[value] || value;
      else if (spec.family === "pick") label = "No. " + value + " picks";
      else if (spec.family === "draft") label = value + " draft";
      el.href = url;
      el.textContent = label + " page \u2192";
      el.hidden = false;
    });
  }

  function applyFilters() {
    if (!DATA || !DATA.seasons) return;
    shownRows = ROWS_STEP;

    var f = getFilterState();
    syncFilterPageLinks(f);
    filtered = DATA.seasons.filter(function (r) {
      return matchesFilter(r, f);
    });

    // If multi-season range and combine is checked, aggregate by player.
    //
    // One exception: a search that resolves to exactly one player opens that
    // player's season table whichever way the box is set. Collapsing a single
    // name into a single aggregate row is not what someone who searched that
    // name is asking for, and the box has nothing to combine. Searches that
    // match more than one player keep the combine behaviour untouched, and the
    // box keeps its checked state for when the player filter is cleared.
    var fromYear = seasonYear(f.seasonFrom);
    var toYear = seasonYear(f.seasonTo);
    var isMultiSeason = fromYear !== toYear;
    var isSinglePlayer = isSinglePlayerResult(filtered);
    var combineWrap = document.getElementById("combineToggleWrap");
    var combineEl = document.getElementById("combineToggle");
    if (combineWrap) {
      combineWrap.style.display = (isMultiSeason && !isSinglePlayer) ? "" : "none";
    }
    var isCombineActive = isMultiSeason && !isSinglePlayer && combineEl && combineEl.checked;
    if (isCombineActive) {
      filtered = combineByPlayer(filtered);
    }

    // Auto-hide LG RANK in combined mode, restore when not combined
    if (isCombineActive) {
      if (_savedRankVis == null) {
        _savedRankVis = {
          salary_rank_league: visibleCols["salary_rank_league"]
        };
      }
      visibleCols["salary_rank_league"] = false;
    } else if (_savedRankVis != null) {
      visibleCols["salary_rank_league"] = _savedRankVis.salary_rank_league;
      _savedRankVis = null;
    }
    buildColumnToggles();

    // Sort
    sortData();

    // Update URL state
    saveStateToURL();

    // Render
    renderBreadcrumbs();
    updatePageTitle();
    renderTable();
  }

  // ---- Sorting ----
  function sortData() {
    var col = sortCol;
    var dir = sortDir === "asc" ? 1 : -1;
    filtered.sort(function (a, b) {
      var va, vb;
      // For season column, use numeric year for sorting (handles combined "X to Y" strings)
      if (col === "season") {
        va = a._seasonYear || seasonYear(a.season);
        vb = b._seasonYear || seasonYear(b.season);
        if (va === vb) return 0;
        return (va - vb) * dir;
      }
      va = a[col];
      vb = b[col];
      // Handle nulls: push to end
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      // Strings
      if (typeof va === "string" && typeof vb === "string") {
        return va.localeCompare(vb) * dir;
      }
      // Arrays (awards)
      if (Array.isArray(va)) {
        return (va.length - vb.length) * dir;
      }
      // Numbers
      return (va - vb) * dir;
    });
  }

  // ---- Breadcrumb Rendering (shows all active filters) ----
  function renderBreadcrumbs() {
    var bar = document.getElementById("breadcrumbBar");
    var trail = document.getElementById("breadcrumbTrail");
    var f = getFilterState();
    var tags = [];

    // Default season to compare against
    var defaultSeason = DEFAULT_SEASON;
    var isDefaultSeason = (f.seasonFrom === defaultSeason && f.seasonTo === defaultSeason);

    // Season (only show if not default)
    if (!isDefaultSeason && f.seasonFrom && f.seasonTo) {
      var sLabel = f.seasonFrom === f.seasonTo ? f.seasonFrom : f.seasonFrom + " to " + f.seasonTo;
      tags.push({ label: "Season", value: sLabel, clear: function() {
        document.getElementById("seasonFrom").value = defaultSeason;
        document.getElementById("seasonTo").value = defaultSeason;
        document.querySelectorAll(".season-preset-btn.active").forEach(function(b){ b.classList.remove("active"); });
      }});
    }

    // Player
    if (f.playerSearch) tags.push({ label: "Player", value: f.playerSearch, clear: function() {
      document.getElementById("playerSearch").value = "";
      _exactPlayer = null;
    }});

    // Position
    if (f.positions.length > 0) tags.push({ label: "Pos", value: f.positions.join(", "), clear: function() {
      document.querySelectorAll("#positionFilter .filter-chip.active").forEach(function(c){ c.classList.remove("active"); });
    }});

    // College
    if (f.college) tags.push({ label: "College/Club", value: f.college, clear: function() {
      document.getElementById("collegeFilter").value = "";
    }});

    // Age
    if (f.ageMin != null || f.ageMax != null) {
      var v = fmtRange(f.ageMin, f.ageMax);
      tags.push({ label: "Age", value: v, clear: function() {
        document.getElementById("ageMin").value = "";
        document.getElementById("ageMax").value = "";
      }});
    }

    // Experience
    if (f.expMin != null || f.expMax != null) {
      tags.push({ label: "Exp", value: fmtRange(f.expMin, f.expMax), clear: function() {
        document.getElementById("expMin").value = "";
        document.getElementById("expMax").value = "";
      }});
    }

    // Draft Pick
    if (f.draftMin != null || f.draftMax != null) {
      tags.push({ label: "Pick", value: fmtRange(f.draftMin, f.draftMax), clear: function() {
        document.getElementById("draftMin").value = "";
        document.getElementById("draftMax").value = "";
      }});
    }

    // Draft Year
    if (f.draftYearMin != null || f.draftYearMax != null) {
      tags.push({ label: "Draft Class", value: fmtRange(f.draftYearMin, f.draftYearMax), clear: function() {
        document.getElementById("draftYearMin").value = "";
        document.getElementById("draftYearMax").value = "";
      }});
    }

    // Nationality
    if (f.nationality) tags.push({ label: "Nationality", value: f.nationality, clear: function() {
      document.getElementById("nationality").value = "";
    }});

    // Team
    if (f.team) tags.push({ label: "Team", value: f.team, clear: function() {
      document.getElementById("teamFilter").value = "";
    }});

    // Salary
    if (f.salaryMin != null || f.salaryMax != null) {
      tags.push({ label: "Salary", value: fmtRange$(f.salaryMin, f.salaryMax), clear: function() {
        document.getElementById("salaryMin").value = "";
        document.getElementById("salaryMax").value = "";
      }});
    }

    // Cap %
    if (f.capPctMin != null || f.capPctMax != null) {
      tags.push({ label: "Cap%", value: fmtRangePct(f.capPctMin, f.capPctMax), clear: function() {
        document.getElementById("capPctMin").value = "";
        document.getElementById("capPctMax").value = "";
      }});
    }

    // League Rank
    if (_exactLeagueRank != null) {
      tags.push({ label: "Lg Rank", value: "#" + _exactLeagueRank, clear: function() {
        _exactLeagueRank = null;
      }});
    } else if (f.leagueRank != null) {
      tags.push({ label: "Lg Rank", value: "Top " + f.leagueRank, clear: function() {
        document.getElementById("leagueRank").value = "";
      }});
    }

    // Exact position (from cell click)
    if (_exactPos) {
      tags.push({ label: "Pos", value: _exactPos, clear: function() {
        _exactPos = null;
      }});
    }

    // Cost per point
    if (f.cppMin != null || f.cppMax != null) {
      tags.push({ label: "$/Point", value: fmtRange$(f.cppMin, f.cppMax), clear: function() {
        document.getElementById("cppMin").value = "";
        document.getElementById("cppMax").value = "";
      }});
    }

    // Cost per game
    if (f.cpgMin != null || f.cpgMax != null) {
      tags.push({ label: "$/Game", value: fmtRange$(f.cpgMin, f.cpgMax), clear: function() {
        document.getElementById("cpgMin").value = "";
        document.getElementById("cpgMax").value = "";
      }});
    }

    // Career Earnings
    if (f.earningsMin != null || f.earningsMax != null) {
      tags.push({ label: "Career $", value: fmtRange$(f.earningsMin, f.earningsMax), clear: function() {
        document.getElementById("earningsMin").value = "";
        document.getElementById("earningsMax").value = "";
      }});
    }

    // Stats: PPG, RPG, APG, FG%, 3P%, FT%, GP
    var statFilters = [
      { label: "PPG", min: f.ppgMin, max: f.ppgMax, minId: "ppgMin", maxId: "ppgMax" },
      { label: "RPG", min: f.rpgMin, max: f.rpgMax, minId: "rpgMin", maxId: "rpgMax" },
      { label: "APG", min: f.apgMin, max: f.apgMax, minId: "apgMin", maxId: "apgMax" },
      { label: "FG%", min: f.fgPctMin, max: f.fgPctMax, minId: "fgPctMin", maxId: "fgPctMax" },
      { label: "3P%", min: f.tpPctMin, max: f.tpPctMax, minId: "tpPctMin", maxId: "tpPctMax" },
      { label: "FT%", min: f.ftPctMin, max: f.ftPctMax, minId: "ftPctMin", maxId: "ftPctMax" },
      { label: "GP", min: f.gpMin, max: f.gpMax, minId: "gpMin", maxId: "gpMax" },
    ];
    statFilters.forEach(function(sf) {
      if (sf.min != null || sf.max != null) {
        tags.push({ label: sf.label, value: fmtRange(sf.min, sf.max), clear: (function(minId, maxId) {
          return function() {
            document.getElementById(minId).value = "";
            document.getElementById(maxId).value = "";
          };
        })(sf.minId, sf.maxId) });
      }
    });

    // Awards
    if (f.awards.length > 0) {
      tags.push({ label: "Award", value: f.awards.map(function(a) {
        // Shorten for display
        if (a === "Most Valuable Player") return "MVP";
        if (a === "Defensive Player of the Year") return "DPOY";
        if (a === "Most Improved Player") return "MIP";
        if (a === "Rookie of the Year") return "ROY";
        if (a === "Sixth Man of the Year") return "6MOY";
        if (a === "Player of the Week") return "POTW";
        if (a === "Player of the Month") return "POTM";
        if (a === "Defensive Player of the Month") return "DPOTM";
        return a;
      }).join(", "), clear: function() {
        document.querySelectorAll("#awardsFilter .filter-chip.active").forEach(function(c){ c.classList.remove("active"); });
      }});
    }
    if (f.hasAnyAward) tags.push({ label: "Has Award", value: "Yes", clear: function() {
      document.getElementById("hasAnyAward").checked = false;
    }});

    // Teammate filter
    if (_teammateFilter && _teammateLabel) {
      tags.push({ label: "Teammates of", value: _teammateLabel, clear: function() {
        _teammateFilter = null;
        _teammateLabel = null;
        _teammateExclude = null;
      }});
    }

    // Undrafted filter
    if (_undraftedFilter) {
      tags.push({ label: "Draft", value: "Undrafted", clear: function() {
        _undraftedFilter = false;
      }});
    }

    // Render
    updateFilterCount(tags.length);
    if (tags.length === 0) {
      bar.style.display = "none";
      syncMobileTopOffset();
      return;
    }
    bar.style.display = "";
    trail.innerHTML = "";
    tags.forEach(function(t) {
      var tag = document.createElement("span");
      tag.className = "breadcrumb-tag";
      tag.innerHTML = '<span class="bc-col">' + escHtml(t.label) + ':</span> ' + escHtml(t.value) + ' <span class="bc-remove" title="Remove filter">\u00D7</span>';
      tag.querySelector(".bc-remove").addEventListener("click", function(e) {
        e.stopPropagation();
        t.clear();
        applyFilters();
      });
      trail.appendChild(tag);
    });
    syncMobileTopOffset();
  }

  // Range formatting helpers for breadcrumbs
  function fmtRange(min, max) {
    if (min != null && max != null) {
      return min === max ? String(min) : min + "–" + max;
    }
    if (min != null) return "≥" + min;
    return "≤" + max;
  }

  function fmtRange$(min, max) {
    if (min != null && max != null) return fmtSalary(min) + "–" + fmtSalary(max);
    if (min != null) return "≥" + fmtSalary(min);
    return "≤" + fmtSalary(max);
  }

  function fmtRangePct(min, max) {
    if (min != null && max != null) return min + "%–" + max + "%";
    if (min != null) return "≥" + min + "%";
    return "≤" + max + "%";
  }

  function breadcrumbHome() {
    clearFilters();
  }

  // ---- Dynamic Page Title ----
  function titleCase(str) {
    return str.replace(/\b\w/g, function(c) { return c.toUpperCase(); });
  }

  function updatePageTitle() {
    var base = "HoopsMatic";
    // If a preset is active, use its label
    if (activePreset && activePreset.label) {
      document.title = activePreset.label + " | " + base;
      return;
    }
    // Build title from active filters
    var parts = [];
    var f = getFilterState();

    // Player name (capitalized)
    if (f.playerSearch) parts.push(titleCase(f.playerSearch) + " Salaries");

    // Teammate
    if (_teammateLabel) parts.push(_teammateLabel + " Teammates' Salaries");

    // Team (full name)
    if (f.team) parts.push((TEAM_NAMES[f.team] || f.team) + " Salaries");

    // College
    if (f.college) parts.push(f.college + " Alumni Salaries");

    // Nationality
    if (f.nationality) {
      var natAdj = {
        "United States":"American","Canada":"Canadian","France":"French","Australia":"Australian",
        "Serbia":"Serbian","Nigeria":"Nigerian","Germany":"German","Spain":"Spanish",
        "Croatia":"Croatian","Turkey":"Turkish","Brazil":"Brazilian","Lithuania":"Lithuanian",
        "Slovenia":"Slovenian","Great Britain":"British","Dominican Republic":"Dominican",
        "Argentina":"Argentinian","Greece":"Greek","Cameroon":"Cameroonian","Japan":"Japanese",
        "Italy":"Italian","China":"Chinese","Puerto Rico":"Puerto Rican","Ukraine":"Ukrainian",
        "Mexico":"Mexican","Israel":"Israeli","New Zealand":"New Zealand"
      };
      var adj = natAdj[f.nationality] || f.nationality;
      parts.push("Highest-Paid " + adj + " Players");
    }

    // Position
    if (f.positions.length > 0) {
      var posNames = { G: "Guards", F: "Forwards", C: "Centers" };
      var posLabels = f.positions.map(function(p) { return posNames[p] || p; });
      parts.push("Highest-Paid " + posLabels.join(" & "));
    }

    // Awards
    if (f.awards.length > 0) {
      var awardNames = {
        "Most Valuable Player": "MVP",
        "All-Star": "All-Star",
        "Champion": "NBA Champion",
        "All-NBA": "All-NBA",
        "All-Defensive": "All-Defensive",
        "Defensive Player of the Year": "DPOY",
        "Most Improved Player": "MIP",
        "Rookie of the Year": "Rookie of the Year",
        "Sixth Man of the Year": "Sixth Man",
        "Player of the Week": "Player of the Week",
        "Player of the Month": "Player of the Month",
        "Defensive Player of the Month": "Defensive Player of the Month"
      };
      var aLabels = f.awards.map(function(a) { return awardNames[a] || a; });
      parts.push(aLabels.join(" & ") + " Salaries");
    }

    // Salary threshold
    if (f.salaryMin != null && f.salaryMin >= 30000000) parts.push(fmtSalary(f.salaryMin) + "+ Club");

    // Career earnings
    if (f.earningsMin != null) parts.push(fmtSalary(f.earningsMin) + "+ Career Earnings");

    // PPG threshold
    if (f.ppgMin != null) parts.push(f.ppgMin + "+ PPG Scorers");

    // Age
    if (f.ageMin != null && f.ageMax != null) parts.push("Age " + f.ageMin + "–" + f.ageMax + " Players");
    else if (f.ageMin != null) parts.push("Age " + f.ageMin + "+ Players");
    else if (f.ageMax != null) parts.push("Under " + (f.ageMax + 1) + " Players");

    // Draft
    if (_undraftedFilter) parts.push("Undrafted Players' Salaries");
    if (f.draftMin != null && f.draftMax != null && f.draftMin === 1 && f.draftMax === 1) parts.push("#1 Overall Picks");
    else if (f.draftMin != null && f.draftMax != null) parts.push("Picks " + f.draftMin + "–" + f.draftMax);

    // Experience
    if (f.expMax != null && f.expMax <= 4) parts.push("Rookie-Scale Contracts");

    // Season
    var defaultSeason = DEFAULT_SEASON;
    var seasonLabel = "";
    if (f.seasonFrom === f.seasonTo) {
      seasonLabel = f.seasonFrom;
    } else {
      seasonLabel = f.seasonFrom + " to " + f.seasonTo;
    }

    if (parts.length > 0) {
      // Add season context if not default
      var isDefault = (f.seasonFrom === defaultSeason && f.seasonTo === defaultSeason);
      if (!isDefault && f.seasonFrom === f.seasonTo) {
        document.title = parts.join(" \u2014 ") + " (" + seasonLabel + ") | " + base;
      } else {
        document.title = parts.join(" \u2014 ") + " | " + base;
      }
    } else {
      document.title = "NBA Salary Season Finder \u2014 " + seasonLabel + " | " + base;
    }
  }

  // ---- Clickable Cell Filter ----
  function handleCellClick(colKey, rawValue) {
    if (!rawValue || rawValue === "-") return;

    // Save current season range before clearing filters
    var curFrom = document.getElementById("seasonFrom").value;
    var curTo = document.getElementById("seasonTo").value;

    // Columns that should open all seasons (ignore current range)
    var allSeasonsCols = { player: true, draft_year: true, salary_rank_league: true };

    // Clean slate: clear ALL filters
    clearFiltersQuiet();

    // Restore season range for most columns; open all seasons for exceptions
    var seasons = DATA.seasons_list || [];
    var asc = seasons.slice().reverse();
    if (allSeasonsCols[colKey]) {
      document.getElementById("seasonFrom").value = asc[0] || "";
      document.getElementById("seasonTo").value = seasons[0] || "";
    } else {
      document.getElementById("seasonFrom").value = curFrom;
      document.getElementById("seasonTo").value = curTo;
    }

    // Helper: set ±10% range on two inputs
    function setRange10(minId, maxId, val) {
      var n = parseFloat(val);
      if (isNaN(n) || n === 0) return;
      var lo = Math.round(n * 0.9);
      var hi = Math.round(n * 1.1);
      document.getElementById(minId).value = lo;
      document.getElementById(maxId).value = hi;
    }

    // Helper: set ±10% range for decimal stats
    function setRange10Dec(minId, maxId, val) {
      var n = parseFloat(val);
      if (isNaN(n)) return;
      var lo = (n * 0.9).toFixed(1);
      var hi = (n * 1.1).toFixed(1);
      document.getElementById(minId).value = lo;
      document.getElementById(maxId).value = hi;
    }

    switch (colKey) {
      case "player":
        document.getElementById("playerSearch").value = rawValue;
        // Disable combine so user sees individual seasons
        var combineEl = document.getElementById("combineToggle");
        if (combineEl) combineEl.checked = false;
        sortCol = "season";
        sortDir = "desc";
        break;
      case "season":
        document.getElementById("seasonFrom").value = rawValue;
        document.getElementById("seasonTo").value = rawValue;
        sortCol = "salary";
        sortDir = "desc";
        break;
      case "team":
        document.getElementById("teamFilter").value = rawValue;
        break;
      case "nationality":
        document.getElementById("nationality").value = rawValue;
        break;
      case "college":
        document.getElementById("collegeFilter").value = rawValue;
        break;
      case "pos":
        _exactPos = rawValue;
        break;
      case "awards":
        // Use case-insensitive substring to match award badge click to a chip
        var rawLower = rawValue.toLowerCase();
        document.querySelectorAll("#awardsFilter .filter-chip").forEach(function (c) {
          if (rawLower.indexOf(c.dataset.value.toLowerCase()) >= 0) c.classList.add("active");
        });
        // If the award doesn't match any chip, use hasAnyAward
        var matched = false;
        document.querySelectorAll("#awardsFilter .filter-chip.active").forEach(function () { matched = true; });
        if (!matched) document.getElementById("hasAnyAward").checked = true;
        break;
      // Exact match columns
      case "years_exp":
        document.getElementById("expMin").value = rawValue;
        document.getElementById("expMax").value = rawValue;
        break;
      case "age":
        document.getElementById("ageMin").value = rawValue;
        document.getElementById("ageMax").value = rawValue;
        break;
      case "gp":
        document.getElementById("gpMin").value = rawValue;
        document.getElementById("gpMax").value = rawValue;
        break;
      case "draft_pick":
        document.getElementById("draftMin").value = rawValue;
        document.getElementById("draftMax").value = rawValue;
        break;
      case "draft_year":
        document.getElementById("draftYearMin").value = rawValue;
        document.getElementById("draftYearMax").value = rawValue;
        break;
      // Exact rank match
      case "salary_rank_league":
        _exactLeagueRank = parseInt(rawValue, 10);
        break;
      // ±10% range columns (salary/money)
      case "salary":
        setRange10("salaryMin", "salaryMax", rawValue);
        break;
      case "salary_cap_pct":
        setRange10Dec("capPctMin", "capPctMax", rawValue);
        break;
      case "cost_per_point":
        setRange10("cppMin", "cppMax", rawValue);
        visibleCols["cost_per_point"] = true;
        buildColumnToggles();
        break;
      case "cost_per_game":
        setRange10("cpgMin", "cpgMax", rawValue);
        visibleCols["cost_per_game"] = true;
        buildColumnToggles();
        break;
      case "career_earnings":
        setRange10("earningsMin", "earningsMax", rawValue);
        break;
      // ±10% range columns (stats)
      case "ppg":
        setRange10Dec("ppgMin", "ppgMax", rawValue);
        break;
      case "rpg":
        setRange10Dec("rpgMin", "rpgMax", rawValue);
        break;
      case "apg":
        setRange10Dec("apgMin", "apgMax", rawValue);
        break;
      case "spg":
        // SPG filter inputs don't exist in sidebar, skip range
        break;
      case "bpg":
        // BPG filter inputs don't exist in sidebar, skip range
        break;
      case "fg_pct":
        setRange10Dec("fgPctMin", "fgPctMax", rawValue);
        break;
      case "tp_pct":
        setRange10Dec("tpPctMin", "tpPctMax", rawValue);
        break;
      case "ft_pct":
        setRange10Dec("ftPctMin", "ftPctMax", rawValue);
        break;
      default:
        return; // not a filterable column
    }

    applyFilters();
    scrollToTop();
  }

  /* ============================================
     Player season table

     One row per season for a single player, oldest first, so seasons already
     under contract for the future fall at the bottom of the list. Built as a
     standalone function over plain season records plus an options bag — no
     reads of the page's filter state, no DOM lookups — so the pre-rendered
     player pages can call it with the same records straight out of data.json.
     Exposed on window at the bottom of this file.
     ============================================ */

  // Season, Team, Salary, % of cap, League rank, Team rank, Career earnings,
  // Age, GP, PPG, RPG and APG. A season's awards ride as badges under the
  // season link rather than in a column of their own, so the table fits the
  // page without scrolling sideways. ps-wide marks the columns a phone drops
  // (below 700px) so the money columns keep their room.
  const PLAYER_SEASON_COLUMNS = [
    { key: "season",             label: "Season",    cls: "ps-season" },
    { key: "team",               label: "Team",      cls: "ps-team" },
    { key: "salary",             label: "Salary",    cls: "ps-num ps-salary" },
    { key: "salary_cap_pct",     label: "% of cap",  cls: "ps-num" },
    { key: "salary_rank_league", label: "Lg rank",   cls: "ps-num" },
    { key: "salary_rank_team",   label: "Tm rank",   cls: "ps-num ps-wide" },
    { key: "career_earnings",    label: "Career $",  cls: "ps-num ps-career" },
    { key: "age",                label: "Age",       cls: "ps-num ps-wide" },
    { key: "gp",                 label: "GP",        cls: "ps-num ps-wide" },
    { key: "ppg",                label: "PPG",       cls: "ps-num ps-wide" },
    { key: "rpg",                label: "RPG",       cls: "ps-num ps-wide" },
    { key: "apg",                label: "APG",       cls: "ps-num ps-wide" },
  ];

  // Short money for the split-team cell, where two or three figures share one
  // column. The exact number rides along in the title attribute.
  function fmtSalaryShort(val) {
    if (val == null) return "-";
    var n = Math.round(val);
    if (Math.abs(n) >= 1000000) return "$" + (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    if (Math.abs(n) >= 1000) return "$" + Math.round(n / 1000) + "K";
    return "$" + n;
  }

  // Compact money for a phone's Salary and Career $ columns. Under $1M, the
  // nearest thousand ($750K, $507K); from $1M, millions to one decimal, two
  // under $10M ($1.96M, $26.2M, $181.5M). A figure that rounds up to the next
  // unit takes that unit's form, so it never reads "$1000K" or "$10.00M",
  // and one too small to be a thousand stays exact rather than "$0K".
  function fmtSalaryCompact(val) {
    var sign = val < 0 ? "-" : "";
    var k = Math.round(Math.abs(val) / 1000);
    if (k === 0) return fmtSalary(val);
    if (k < 1000) return sign + "$" + k + "K";
    var m = Math.abs(val) / 1000000;
    var two = Math.round(m * 100) / 100 < 10;
    return sign + "$" + m.toFixed(two ? 2 : 1) + "M";
  }

  // Both forms ride in the cell; the stylesheet shows the full figure and,
  // where the table drops to its phone columns, the compact one instead.
  function playerSeasonMoneyCell(val) {
    if (val == null) return '<span class="ps-empty">-</span>';
    return '<span class="ps-money-full">' + fmtSalary(val) + "</span>" +
      '<span class="ps-money-short">' + fmtSalaryCompact(val) + "</span>";
  }

  function playerSeasonTeamCell(record, clickable, links) {
    var ts = record.team_salaries;
    var teamUrls = (links && links.team) || null;
    var wrap = function (abbr) {
      var href = teamUrls && teamUrls[abbr];
      if (href) {
        return '<a class="team-link" href="' + escAttr(href) + '">' + escHtml(abbr) + "</a>";
      }
      if (!clickable) return escHtml(abbr);
      return '<span class="team-link clickable" data-col="team" data-val="' + escAttr(abbr) + '">' + escHtml(abbr) + "</span>";
    };

    // Mid-season move: team_salaries carries what each team actually paid.
    // Read in the order he played for them, which the record's team string
    // carries; a payer the string does not name falls in behind, by amount.
    if (ts && Object.keys(ts).length > 1) {
      var played = String(record.team || "").split(",").map(function (t) { return t.trim(); });
      var keys = Object.keys(ts).sort(function (a, b) {
        var ia = played.indexOf(a), ib = played.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return ts[b] - ts[a];
      });
      return '<span class="ps-team-split">' + keys.map(function (t) {
        return '<span class="ps-team-part">' + wrap(t) +
          ' <span class="ps-team-amt" title="' + escAttr(fmtSalary(ts[t])) + '">' + fmtSalaryShort(ts[t]) + "</span></span>";
      }).join('<span class="ps-team-sep">/</span>') + "</span>";
    }

    var teams = String(record.team || "").split(",").map(function (t) { return t.trim(); }).filter(Boolean);
    if (teams.length === 0) return "-";
    // <wbr> lets a narrow table put each team on its own line
    return teams.map(wrap).join('<span class="ps-team-sep">/</span><wbr>');
  }

  // A season's awards, as badges under the season label. Empty when there
  // are none, so a season with no award is just its label.
  function playerSeasonAwards(awards, clickable, links) {
    if (!awards || awards.length === 0) return "";
    return '<span class="ps-season-awards">' +
      awardBadges(awards, null, clickable, links && links.awards) + "</span>";
  }

  /**
   * Build the markup for a player's season table.
   *
   * @param {Array}  records  season records for one player (any order)
   * @param {Object} [opts]
   *   opts.currentSeason  season treated as "now"; anything after it is
   *                       contracted money. Defaults to the tool's own
   *                       default-season calculation.
   *   opts.playerName     shown above the table; omit to skip the heading.
   *   opts.clickable      wire team / award cells for click-to-filter
   *                       (default true in the app, pass false when
   *                       pre-rendering a static page).
   *   opts.links          turn the cells into links instead of filter
   *                       triggers, for a pre-rendered page:
   *                       {team: {ATL: url}, season: {"2026-27": url},
   *                        awards: "<tool root>"}. A cell with no URL in the
   *                       map is left as plain text.
   * @returns {string} HTML for the frame plus the table
   */
  function buildPlayerSeasonTable(records, opts) {
    opts = opts || {};
    var currentSeason = opts.currentSeason || DEFAULT_SEASON || "";
    var currentYear = seasonYear(currentSeason);
    var clickable = opts.clickable !== false;
    var links = opts.links || null;

    var rows = (records || []).slice().sort(function (a, b) {
      return seasonYear(a.season) - seasonYear(b.season);
    });

    var html = "";
    if (opts.playerName) {
      html += '<div class="ps-head"><h2 class="ps-name">' + escHtml(opts.playerName) + "</h2>" +
        '<span class="ps-count">' + rows.length + (rows.length === 1 ? " season" : " seasons") + "</span></div>";
    }

    html += '<div class="ps-frame"><table class="player-season-table"><thead><tr>';
    PLAYER_SEASON_COLUMNS.forEach(function (col) {
      html += '<th class="' + col.cls + '" scope="col">' + escHtml(col.label) + "</th>";
    });
    html += "</tr></thead><tbody>";

    rows.forEach(function (r) {
      var isFuture = currentYear > 0 && seasonYear(r.season) > currentYear;
      html += '<tr class="ps-row' + (isFuture ? " ps-contracted" : "") + '">';

      PLAYER_SEASON_COLUMNS.forEach(function (col) {
        var v = r[col.key];
        var cell;
        switch (col.key) {
          case "season":
            var label = escHtml(r.season || "-");
            var seasonHref = links && links.season && links.season[r.season];
            if (seasonHref) {
              label = '<a href="' + escAttr(seasonHref) + '">' + label + "</a>";
            }
            cell = '<th class="' + col.cls + '" scope="row"><span class="ps-season-label">' + label + "</span>" +
              playerSeasonAwards(r.awards, clickable, links) + "</th>";
            html += cell;
            return;
          case "team":
            cell = playerSeasonTeamCell(r, clickable, links);
            break;
          case "salary":
          case "career_earnings":
            cell = playerSeasonMoneyCell(v);
            break;
          case "salary_cap_pct":
            cell = v == null ? '<span class="ps-empty">-</span>' : fmtPct(v);
            break;
          case "ppg":
          case "rpg":
          case "apg":
            cell = v == null ? '<span class="ps-empty">-</span>' : fmtStat(v);
            break;
          default:
            cell = v == null || v === "" ? '<span class="ps-empty">-</span>' : escHtml(String(v));
        }
        html += '<td class="' + col.cls + '">' + cell + "</td>";
      });

      html += "</tr>";
    });

    html += "</tbody></table></div>";

    if (rows.some(function (r) { return currentYear > 0 && seasonYear(r.season) > currentYear; })) {
      html += '<p class="ps-note">Shaded rows: scheduled salary, not yet paid.</p>';
    }

    return html;
  }

  // Is the current result set a single player the user asked for by name?
  // Returns that player's records, or null when the generic results table
  // should render instead.
  // True when a result set is one named player: the player filter is set and
  // every remaining record carries the same name. A name that matches two
  // players ("Jabari Smith" also matches "Jabari Smith Sr") is not one player.
  function isSinglePlayerResult(records) {
    var input = document.getElementById("playerSearch");
    if (!input || !input.value.trim()) return false;
    if (!records || records.length === 0) return false;
    var name = records[0].player;
    for (var i = 1; i < records.length; i++) {
      if (records[i].player !== name) return false;
    }
    return true;
  }

  function playerViewRecords() {
    if (!isSinglePlayerResult(filtered)) return null;
    if (filtered[0]._combined) return null;
    return filtered;
  }

  function renderPlayerView(records) {
    var host = document.getElementById("playerView");
    document.getElementById("tableWrapper").style.display = "none";
    document.getElementById("sortBar").style.display = "none";
    document.getElementById("moreRows").hidden = true;
    document.getElementById("colToggles").style.display = "none";
    document.getElementById("emptyState").style.display = "none";
    host.style.display = "";
    host.innerHTML = buildPlayerSeasonTable(records, {
      currentSeason: DEFAULT_SEASON,
      playerName: records[0].player,
      clickable: true,
    });
    document.getElementById("resultsCount").textContent =
      "Showing " + records.length.toLocaleString() + (records.length === 1 ? " season" : " seasons");
  }

  // ---- Table Rendering ----
  function renderTable() {
    // A single named player renders as the player season table instead.
    var pv = playerViewRecords();
    if (pv) {
      renderPlayerView(pv);
      return;
    }
    document.getElementById("playerView").style.display = "none";
    document.getElementById("playerView").innerHTML = "";
    document.getElementById("colToggles").style.display = "";
    document.getElementById("tableWrapper").style.display = "";
    document.getElementById("sortBar").style.display = "";

    var activeCols = COLUMNS.filter(function (c) {
      return c.key === "rank" || visibleCols[c.key];
    });

    // Header
    var thead = document.getElementById("tableHead");
    var headerRow = "<tr>";
    activeCols.forEach(function (col) {
      var isSorted = col.key === sortCol;
      var arrow = col.sortable ? '<span class="sort-arrow">' + (isSorted ? (sortDir === "asc" ? "\u25B2" : "\u25BC") : "\u25BC") + "</span>" : "";
      // the class names the column so the 768px rule can hide the awards one
      var classes = [columnClass(col)];
      if (isSorted) classes.push("sorted");
      if (col.key === "awards") classes.push("awards-header");
      var cls = ' class="' + classes.join(" ") + '"';
      var clickAttr = col.sortable ? ' data-sort="' + col.key + '"' : "";
      headerRow += "<th" + cls + clickAttr + ">" + col.label + arrow + "</th>";
    });
    headerRow += "</tr>";
    thead.innerHTML = headerRow;
    renderSortBar(activeCols);

    // Bind sort clicks
    thead.querySelectorAll("th[data-sort]").forEach(function (th) {
      th.addEventListener("click", function () {
        var key = th.dataset.sort;
        if (sortCol === key) {
          sortDir = sortDir === "asc" ? "desc" : "asc";
        } else {
          sortCol = key;
          sortDir = "desc";
        }
        sortData();
        renderTable();
      });
    });

    // Body - render all results (no pagination)
    var total = filtered.length;
    var tbody = document.getElementById("tableBody");
    var html = "";

    if (total === 0) {
      document.getElementById("emptyState").style.display = "";
      tbody.innerHTML = "";
    } else {
      document.getElementById("emptyState").style.display = "none";
      // A phone shows each result on two lines: name and salary, then season, team,
      // age and the sorted figure. The other columns open with the row's own button.
      var folded = activeCols.filter(function (c) {
        return LINE_COLS.indexOf(c.key) < 0 && c.key !== sortCol;
      }).length;
      filtered.forEach(function (record, idx) {
        html += idx < shownRows ? "<tr>" : "<tr hidden>";
        // Use display overrides for team-filtered multi-team records
        var displaySalary = record._display_salary != null ? record._display_salary : record.salary;
        var displayTeam = record._display_team || record.team;
        activeCols.forEach(function (col) {
          if (col.key === "rank") {
            html += '<td class="' + columnClass(col) + '">' + (idx + 1) + "</td>";
          } else {
            var val = record[col.key];
            // Override salary and team for multi-team filtered records
            if (col.key === "salary") val = displaySalary;
            if (col.key === "team") val = displayTeam;
            var tdClass = columnClass(col);
            // the column's own name and the sorted mark: css/styles.css picks a phone's two lines by them
            tdClass += " col-" + col.key + (col.key === sortCol ? " is-sorted" : "");

            // Presentation only: the mobile card layout in css/styles.css prints
            // this as the cell's label once the column headings are gone.
            var lblAttr = ' data-label="' + escAttr(col.label) + '"';

            // Multi-team cell: render each team as separate clickable span
            if (col.key === "team" && val && val.indexOf(", ") >= 0) {
              var teams = val.split(", ");
              tdClass += " clickable-teams";
              var teamHtml = teams.map(function(t) {
                return '<span class="team-link clickable" data-col="team" data-val="' + escAttr(t.trim()) + '">' + escHtml(t.trim()) + '</span>';
              }).join(", ");
              html += '<td class="' + tdClass + '"' + lblAttr + '>' + teamHtml + '</td>';
            } else {
              // Make cells clickable (except awards which use badge-level clicks)
              var hasVal = val != null && val !== "" && (!Array.isArray(val) || val.length > 0);
              if (hasVal && col.key !== "awards") {
                tdClass += " clickable";
                var raw = Array.isArray(val) ? val.join(",") : String(val);
                var cellHtml = col.key === "player"
                  ? playerPageLink(val, record.season)
                  : fmtCell(col, val);
                html += '<td class="' + tdClass + '"' + lblAttr + ' data-col="' + col.key + '" data-val="' + escAttr(raw) + '">' + cellHtml + "</td>";
              } else {
                html += '<td class="' + tdClass + '"' + lblAttr + '>' + fmtCell(col, val, record) + "</td>";
              }
            }
          }
        });
        if (folded) {
          html += '<td class="row-more"><button type="button" aria-expanded="false" aria-label="' + folded +
            " more stats for " + escAttr(record.player) + '">' + folded + " more " + (folded === 1 ? "stat" : "stats") + "</button></td>";
        }
        html += "</tr>";
      });
      tbody.innerHTML = html;
    }
    syncMoreRows();

    // Results count
    var isCombined = total > 0 && filtered[0] && filtered[0]._combined;
    document.getElementById("resultsCount").textContent = isCombined
      ? "Showing " + total.toLocaleString() + (total === 1 ? " player" : " players") + " (combined)"
      : "Showing " + total.toLocaleString() + " results";
  }

  // The cells a phone keeps in sight on a result's two lines
  const LINE_COLS = ["rank", "player", "salary", "season", "team", "age"];

  // On a phone the headings become one "Sort by" menu and a direction button
  function renderSortBar(activeCols) {
    var bar = document.getElementById("sortBar");
    if (!bar) return;
    bar.innerHTML = '<label for="sortBy">Sort by</label><select id="sortBy">' +
      activeCols.filter(function (c) { return c.sortable; }).map(function (c) {
        return '<option value="' + c.key + '"' + (c.key === sortCol ? " selected" : "") + ">" + escHtml(c.label) + "</option>";
      }).join("") + '</select><button type="button" id="sortDirBtn">' +
      (sortDir === "asc" ? "Lowest first" : "Highest first") + "</button>";
    document.getElementById("sortBy").addEventListener("change", function () {
      sortCol = this.value;
      sortDir = "desc";
      sortData();
      renderTable();
    });
    document.getElementById("sortDirBtn").addEventListener("click", function () {
      sortDir = sortDir === "asc" ? "desc" : "asc";
      sortData();
      renderTable();
    });
  }

  function syncMoreRows() {
    var rows = document.getElementById("tableBody").children;
    for (var i = 0; i < rows.length; i++) rows[i].hidden = i >= shownRows;
    var btn = document.getElementById("moreRows");
    btn.hidden = rows.length <= shownRows;
    btn.textContent = "Show " + Math.min(ROWS_STEP, rows.length - shownRows) + " more of " + rows.length.toLocaleString();
  }

  function showMoreRows() {
    var first = document.getElementById("tableBody").children[shownRows];
    shownRows += ROWS_STEP;
    syncMoreRows();
    var link = first && first.querySelector("a");
    if (link) link.focus({ preventScroll: true });
  }

  function toggleRow(btn, open) {
    btn.closest("tr").classList.toggle("open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function saveListPlace() {
    var open = [];
    Array.prototype.forEach.call(document.getElementById("tableBody").children, function (tr, i) {
      if (tr.classList.contains("open")) open.push(i);
    });
    var place = { n: shownRows, open: open, y: Math.round(window.scrollY), sort: sortCol, dir: sortDir, cols: visibleCols };
    window.history.replaceState({ ssf: place }, "", window.location.href);
  }

  function restoreListPlace(place) {
    sortCol = place.sort;
    sortDir = place.dir;
    visibleCols = place.cols;
    shownRows = place.n;
    buildColumnToggles();
    sortData();
    renderTable();
    var rows = document.getElementById("tableBody").children;
    place.open.forEach(function (i) {
      var btn = rows[i] && rows[i].querySelector(".row-more button");
      if (btn) toggleRow(btn, true);
    });
    window.requestAnimationFrame(function () { window.scrollTo(0, place.y); });
  }

  function scrollToTop() {
    var pv = document.getElementById("playerView");
    var target = (pv && pv.style.display !== "none") ? pv : document.getElementById("tableWrapper");
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---- Clear Filters ----
  function clearFiltersQuiet() {
    // Reset all inputs without triggering applyFilters
    var inputs = ["salaryMin", "salaryMax", "capPctMin", "capPctMax",
      "cppMin", "cppMax", "cpgMin", "cpgMax", "earningsMin", "earningsMax",
      "playerSearch", "ageMin", "ageMax", "expMin", "expMax",
      "draftMin", "draftMax", "draftYearMin", "draftYearMax",
      "ppgMin", "ppgMax", "rpgMin", "rpgMax", "apgMin", "apgMax",
      "fgPctMin", "fgPctMax", "tpPctMin", "tpPctMax", "ftPctMin", "ftPctMax",
      "gpMin", "gpMax"];
    inputs.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = "";
    });

    _exactLeagueRank = null;
    _exactPos = null;
    _exactPlayer = null;
    _teammateFilter = null;
    _teammateLabel = null;
    _teammateExclude = null;
    _undraftedFilter = false;
    document.getElementById("leagueRank").value = "";
    document.getElementById("teamFilter").value = "";
    document.getElementById("nationality").value = "";
    document.getElementById("collegeFilter").value = "";
    document.getElementById("hasAnyAward").checked = false;

    // Reset season range to the derived default season
    var seasons = DATA.seasons_list || [];
    var defaultSeason = DEFAULT_SEASON;
    var asc = seasons.slice().reverse();
    document.getElementById("seasonFrom").value = seasons.indexOf(defaultSeason) >= 0 ? defaultSeason : asc[0] || "";
    document.getElementById("seasonTo").value = seasons.indexOf(defaultSeason) >= 0 ? defaultSeason : seasons[0] || "";

    // Clear chips
    document.querySelectorAll(".filter-chip.active").forEach(function (c) { c.classList.remove("active"); });
    document.querySelectorAll(".season-preset-btn.active").forEach(function (c) { c.classList.remove("active"); });
    document.querySelectorAll(".preset-btn.active").forEach(function (c) { c.classList.remove("active"); });
    activePreset = null;
  }

  function clearFilters() {
    clearFiltersQuiet();
    sortCol = "salary";
    sortDir = "desc";
    applyFilters();
  }

  // ---- URL State ----
  /**
   * The hash for one piece of tool state, or "" when it is the default state.
   *
   * Every filter below writes a parameter only when it is set, so the whole
   * question is the season range: the two selects always hold a value, and
   * writing them unconditionally meant the address kept a hash even with
   * nothing filtered. At the default season, on the default sort, with no
   * filters, this returns "" and the caller leaves the address bare.
   *
   * Pure on purpose: it takes the state rather than reading it, so the test
   * suite can ask it questions without a browser.
   *
   * @param {Object} f            getFilterState()'s object
   * @param {string} defaultSeason the season the tool opens on
   * @param {string} sort         the sorted column
   * @param {string} dir          "asc" or "desc"
   * @param {?string} exactPlayer the exact-player lock, if one is set
   * @returns {string} the hash without its "#", or ""
   */
  function hashFor(f, defaultSeason, sort, dir, exactPlayer) {
    var params = {};

    // The season range is the tool's default when both ends are the default
    // season; then it says nothing a bare URL does not already say.
    var seasonIsDefault = !!defaultSeason &&
      f.seasonFrom === defaultSeason && f.seasonTo === defaultSeason;
    if (!seasonIsDefault) {
      if (f.seasonFrom) params.from = f.seasonFrom;
      if (f.seasonTo) params.to = f.seasonTo;
    }
    if (f.salaryMin != null) params.salary_min = f.salaryMin;
    if (f.salaryMax != null) params.salary_max = f.salaryMax;
    if (f.capPctMin != null) params.cap_min = f.capPctMin;
    if (f.capPctMax != null) params.cap_max = f.capPctMax;
    if (f.leagueRank != null) params.lg_rank = f.leagueRank;
    if (f.cppMin != null) params.cpp_min = f.cppMin;
    if (f.cppMax != null) params.cpp_max = f.cppMax;
    if (f.cpgMin != null) params.cpg_min = f.cpgMin;
    if (f.cpgMax != null) params.cpg_max = f.cpgMax;
    if (f.earningsMin != null) params.earn_min = f.earningsMin;
    if (f.earningsMax != null) params.earn_max = f.earningsMax;
    if (f.playerSearch) params.player = f.playerSearch;
    if (exactPlayer) params.player_exact = 1;
    if (f.positions.length > 0) params.pos = f.positions.join(",");
    if (f.ageMin != null) params.age_min = f.ageMin;
    if (f.ageMax != null) params.age_max = f.ageMax;
    if (f.expMin != null) params.exp_min = f.expMin;
    if (f.expMax != null) params.exp_max = f.expMax;
    if (f.ppgMin != null) params.ppg_min = f.ppgMin;
    if (f.ppgMax != null) params.ppg_max = f.ppgMax;
    if (f.rpgMin != null) params.rpg_min = f.rpgMin;
    if (f.rpgMax != null) params.rpg_max = f.rpgMax;
    if (f.apgMin != null) params.apg_min = f.apgMin;
    if (f.apgMax != null) params.apg_max = f.apgMax;
    // the digest's peer links are a games-played floor plus two stat bands, so
    // the games filter has to survive a round trip through the hash
    if (f.gpMin != null) params.gp_min = f.gpMin;
    if (f.gpMax != null) params.gp_max = f.gpMax;
    if (f.team) params.team = f.team;
    if (f.college) params.college = f.college;
    if (f.awards.length > 0) params.awards = f.awards.join(",");
    if (f.hasAnyAward) params.has_award = "1";
    if (sort !== "salary") params.sort = sort;
    if (dir !== "desc") params.dir = dir;

    return Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&");
  }

  function saveStateToURL() {
    var hash = hashFor(getFilterState(), DEFAULT_SEASON, sortCol, sortDir,
                       _exactPlayer);
    if (hash) {
      history.replaceState(null, "", "#" + hash);
    } else {
      // Nothing to say, so say nothing: Clear All leaves the bare URL.
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  function loadStateFromURL() {
    var hash = window.location.hash.substring(1);
    if (!hash) return;

    var params = {};
    hash.split("&").forEach(function (pair) {
      var parts = pair.split("=");
      if (parts.length === 2) {
        params[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1]);
      }
    });

    if (params.from) document.getElementById("seasonFrom").value = params.from;
    if (params.to) document.getElementById("seasonTo").value = params.to;
    if (params.salary_min) document.getElementById("salaryMin").value = params.salary_min;
    if (params.salary_max) document.getElementById("salaryMax").value = params.salary_max;
    if (params.cap_min) document.getElementById("capPctMin").value = params.cap_min;
    if (params.cap_max) document.getElementById("capPctMax").value = params.cap_max;
    if (params.lg_rank) document.getElementById("leagueRank").value = params.lg_rank;
    if (params.cpp_min) document.getElementById("cppMin").value = params.cpp_min;
    if (params.cpp_max) document.getElementById("cppMax").value = params.cpp_max;
    if (params.cpg_min) document.getElementById("cpgMin").value = params.cpg_min;
    if (params.cpg_max) document.getElementById("cpgMax").value = params.cpg_max;
    if (params.earn_min) document.getElementById("earningsMin").value = params.earn_min;
    if (params.earn_max) document.getElementById("earningsMax").value = params.earn_max;
    if (params.player) {
      document.getElementById("playerSearch").value = params.player;
      if (params.player_exact) _exactPlayer = String(params.player).toLowerCase();
    }
    if (params.age_min) document.getElementById("ageMin").value = params.age_min;
    if (params.age_max) document.getElementById("ageMax").value = params.age_max;
    if (params.exp_min) document.getElementById("expMin").value = params.exp_min;
    if (params.exp_max) document.getElementById("expMax").value = params.exp_max;
    if (params.ppg_min) document.getElementById("ppgMin").value = params.ppg_min;
    if (params.ppg_max) document.getElementById("ppgMax").value = params.ppg_max;
    if (params.rpg_min) document.getElementById("rpgMin").value = params.rpg_min;
    if (params.rpg_max) document.getElementById("rpgMax").value = params.rpg_max;
    if (params.gp_min) document.getElementById("gpMin").value = params.gp_min;
    if (params.gp_max) document.getElementById("gpMax").value = params.gp_max;
    if (params.apg_min) document.getElementById("apgMin").value = params.apg_min;
    if (params.apg_max) document.getElementById("apgMax").value = params.apg_max;
    if (params.team) document.getElementById("teamFilter").value = params.team;
    if (params.college) document.getElementById("collegeFilter").value = params.college;
    if (params.has_award === "1") document.getElementById("hasAnyAward").checked = true;

    if (params.pos) {
      params.pos.split(",").forEach(function (p) {
        document.querySelectorAll("#positionFilter .filter-chip").forEach(function (c) {
          if (c.dataset.value === p) c.classList.add("active");
        });
      });
    }

    if (params.awards) {
      params.awards.split(",").forEach(function (a) {
        document.querySelectorAll("#awardsFilter .filter-chip").forEach(function (c) {
          if (c.dataset.value === a) c.classList.add("active");
        });
      });
    }

    if (params.sort) sortCol = params.sort;
    if (params.dir) sortDir = params.dir;
  }


  // ---- Share URL ----
  function shareURL() {
    var url = window.location.href;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(function () {
        var btn = document.getElementById("shareBtn");
        btn.textContent = "Copied!";
        setTimeout(function () { btn.textContent = "Share"; }, 2000);
      });
    }
  }

  /* The player season table is the one piece of this file that is meant to be
     reused outside it — the pre-rendered player pages need the same markup.
     Everything it needs travels in its arguments, so a caller only has to hand
     it records and a current season. */
  window.HoopsMaticPlayerSeasonTable = {
    build: buildPlayerSeasonTable,
    columns: PLAYER_SEASON_COLUMNS,
    awardChips: AWARD_FILTER_CHIPS,
    awardHash: awardFilterHash,
  };

  // The one rule that decides whether the address carries a hash, exposed so
  // the test suite can ask it directly rather than driving a browser.
  window.HoopsMaticToolState = {
    hashFor: hashFor,
  };

  // ---- Start ----
  loadData();
})();

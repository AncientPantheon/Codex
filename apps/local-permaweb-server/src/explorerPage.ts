/**
 * explorerPage.ts — the explorer website's single static HTML document
 * (`docs/work/local-permaweb-testbed/plan-local-permaweb-explorer.md`'s Wave
 * 2 T2). Exports `EXPLORER_PAGE_HTML`, a self-contained document (inline
 * `<style>`/`<script>`, zero external asset requests, zero build step, zero
 * framework) `server.ts` serves verbatim — never templated per-request —
 * at `GET /_explorer`.
 *
 * On load, the inline script calls `GET /_explorer/api/uploads` (a
 * RELATIVE url, so it works unmodified from whatever host/port this server
 * is actually bound to — no origin hard-coded anywhere in this file) and
 * renders one table row per upload: id truncated with the full value in a
 * `title` attribute, owner address, a human-formatted byte size, a readable
 * local timestamp, and an expandable tag list behind a tag-count toggle.
 * Each row has a "Delete" button calling `DELETE
 * /_explorer/api/uploads/:id` and re-rendering the list on success. One
 * "Clear all" button, behind a native `confirm()` prompt (an irreversible
 * wipe of local test data still deserves a confirmation even though it is
 * NOT real permaweb data), calls `DELETE /_explorer/api/uploads`.
 *
 * The page's own visible copy states plainly this is a LOCAL TESTBED, not
 * real Arweave — design.md's "never mistaken for real permaweb behavior"
 * acceptance spirit, applied to the one UI a user actually looks at. An
 * empty upload list renders an honest "Nothing stored yet" message,
 * distinct from the loading state shown while the first fetch is in
 * flight — never a blank table a user could mistake for "broken."
 *
 * TEST COVERAGE — EXPLICIT GAP, not a silent one (review finding,
 * local-permaweb-testbed): this file's content is a plain string this app
 * ships as `text/html`; `server-explorer-integration.test.ts` proves the
 * REAL server serves it (not shadowed by the `GET /:id` catch-all) and
 * that it references the real `/_explorer/api/uploads` endpoint it depends
 * on — but nothing in this app's test suite executes the inline
 * `<script>` itself (no jsdom/happy-dom dependency exists in this app), so
 * `escapeHtml`, `renderTagList`, `formatBytes`, `truncateId`, `deleteOne`'s
 * success/failure branching, and `clearAll`'s `confirm()`-gate are all
 * UNTESTED. This is a deliberate, accepted gap for this iteration — adding
 * a DOM-testing dependency for a handful of small, inspectable browser
 * functions in a local dev-only tool was judged disproportionate to this
 * fix cycle — not an oversight. `escapeHtml` in particular is the ONLY
 * defense between attacker/client-controlled tag names/values and the DOM
 * (`renderTagList` below); a future change to it should add real
 * jsdom-backed coverage rather than extend this comment's acknowledgment
 * indefinitely.
 */

export const EXPLORER_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Local Permaweb Explorer</title>
<style>
  body {
    font-family: system-ui, -apple-system, sans-serif;
    margin: 2rem;
    color: #1a1a1a;
    background: #fafafa;
  }
  h1 {
    margin-bottom: 0.25rem;
  }
  .testbed-banner {
    background: #fff3cd;
    border: 1px solid #e0b000;
    color: #6b5200;
    padding: 0.75rem 1rem;
    border-radius: 6px;
    margin-bottom: 1.5rem;
    font-weight: 600;
  }
  .toolbar {
    margin-bottom: 1rem;
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  button {
    cursor: pointer;
    border: 1px solid #999;
    background: #fff;
    border-radius: 4px;
    padding: 0.35rem 0.75rem;
    font-size: 0.9rem;
  }
  button.danger {
    border-color: #b00020;
    color: #b00020;
  }
  button.danger:hover {
    background: #fdecee;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    background: #fff;
  }
  th, td {
    text-align: left;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid #e2e2e2;
    vertical-align: top;
  }
  th {
    background: #f0f0f0;
  }
  .id-cell {
    font-family: monospace;
  }
  .tag-list {
    margin: 0.25rem 0 0;
    padding-left: 1.1rem;
  }
  .state-message {
    padding: 1rem;
    color: #555;
  }
  .status-line {
    margin-top: 0.5rem;
    min-height: 1.2em;
    color: #555;
  }
</style>
</head>
<body>
  <h1>Local Permaweb Explorer</h1>
  <p class="testbed-banner">
    This is a LOCAL TESTBED, not real Arweave. Nothing listed here is on the
    real permaweb, and nothing deleted here affects real permaweb data.
  </p>

  <div class="toolbar">
    <button id="refresh-button" type="button">Refresh</button>
    <button id="clear-all-button" type="button" class="danger">Clear all</button>
  </div>

  <div id="status-line" class="status-line" role="status"></div>
  <div id="content">
    <p class="state-message" id="loading-message">Loading…</p>
  </div>

<script>
(function () {
  var UPLOADS_API = "/_explorer/api/uploads";
  var contentEl = document.getElementById("content");
  var statusEl = document.getElementById("status-line");

  function setStatus(message) {
    statusEl.textContent = message || "";
  }

  function formatBytes(byteSize) {
    var units = ["B", "KB", "MB", "GB", "TB"];
    var size = Number(byteSize) || 0;
    var unitIndex = 0;
    while (size >= 1024 && unitIndex < units.length - 1) {
      size = size / 1024;
      unitIndex += 1;
    }
    var precision = unitIndex === 0 ? 0 : 1;
    return size.toFixed(precision) + " " + units[unitIndex];
  }

  function formatTimestamp(isoString) {
    var date = new Date(isoString);
    if (isNaN(date.getTime())) {
      return String(isoString);
    }
    return date.toLocaleString();
  }

  function truncateId(id) {
    if (id.length <= 16) {
      return id;
    }
    return id.slice(0, 8) + "…" + id.slice(-6);
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTagList(tags) {
    if (!tags || tags.length === 0) {
      return "<details><summary>0 tags</summary></details>";
    }
    var items = tags
      .map(function (tag) {
        return "<li>" + escapeHtml(tag.name) + " = " + escapeHtml(tag.value) + "</li>";
      })
      .join("");
    return (
      "<details><summary>" +
      tags.length +
      (tags.length === 1 ? " tag" : " tags") +
      '</summary><ul class="tag-list">' +
      items +
      "</ul></details>"
    );
  }

  function renderEmptyState() {
    contentEl.innerHTML = '<p class="state-message" id="empty-message">Nothing stored yet.</p>';
  }

  function renderTable(uploads) {
    var rows = uploads
      .map(function (upload) {
        return (
          "<tr>" +
          '<td class="id-cell" title="' +
          escapeHtml(upload.id) +
          '">' +
          escapeHtml(truncateId(upload.id)) +
          "</td>" +
          "<td>" +
          escapeHtml(upload.ownerAddress) +
          "</td>" +
          "<td>" +
          escapeHtml(formatBytes(upload.byteSize)) +
          "</td>" +
          "<td>" +
          escapeHtml(formatTimestamp(upload.uploadedAt)) +
          "</td>" +
          "<td>" +
          renderTagList(upload.tags) +
          "</td>" +
          '<td><button type="button" class="danger delete-button" data-id="' +
          escapeHtml(upload.id) +
          '">Delete</button></td>' +
          "</tr>"
        );
      })
      .join("");

    contentEl.innerHTML =
      "<table>" +
      "<thead><tr><th>Id</th><th>Owner</th><th>Size</th><th>Uploaded</th><th>Tags</th><th></th></tr></thead>" +
      "<tbody>" +
      rows +
      "</tbody>" +
      "</table>";

    var deleteButtons = contentEl.querySelectorAll(".delete-button");
    deleteButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        deleteOne(button.getAttribute("data-id"));
      });
    });
  }

  function render(uploads) {
    if (uploads.length === 0) {
      renderEmptyState();
      return;
    }
    renderTable(uploads);
  }

  function loadUploads() {
    setStatus("Loading…");
    return fetch(UPLOADS_API)
      .then(function (res) {
        if (!res.ok) {
          throw new Error("failed to load uploads: " + res.status);
        }
        return res.json();
      })
      .then(function (body) {
        setStatus("");
        render(body.uploads || []);
      })
      .catch(function (err) {
        setStatus("Failed to load uploads: " + err.message);
      });
  }

  function deleteOne(id) {
    setStatus("Deleting…");
    fetch(UPLOADS_API + "/" + encodeURIComponent(id), { method: "DELETE" })
      .then(function (res) {
        if (!res.ok) {
          throw new Error("failed to delete upload: " + res.status);
        }
        return loadUploads();
      })
      .catch(function (err) {
        setStatus("Failed to delete upload: " + err.message);
      });
  }

  function clearAll() {
    if (!window.confirm("Delete every stored upload in this local testbed? This cannot be undone.")) {
      return;
    }
    setStatus("Clearing all…");
    fetch(UPLOADS_API, { method: "DELETE" })
      .then(function (res) {
        if (!res.ok) {
          throw new Error("failed to clear uploads: " + res.status);
        }
        return loadUploads();
      })
      .catch(function (err) {
        setStatus("Failed to clear uploads: " + err.message);
      });
  }

  document.getElementById("refresh-button").addEventListener("click", loadUploads);
  document.getElementById("clear-all-button").addEventListener("click", clearAll);

  loadUploads();
})();
</script>
</body>
</html>
`;

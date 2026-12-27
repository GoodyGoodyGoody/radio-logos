/* No services, analytics or framework. Public metadata stays in the browser. */
"use strict";
const input = document.querySelector("#search");
const statusLine = document.querySelector("#status");
const results = document.querySelector("#results");
const fold = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
let stations = [];
function render() {
  const query = fold(input.value.trim());
  const found = query ? stations.filter(row => row.search.includes(query)) : [];
  statusLine.textContent = query ? `${found.length} matching logos${found.length > 50 ? "; showing the first 50. Narrow your search." : "."}` : `${stations.length} logos. Enter a station name to begin.`;
  results.replaceChildren();
  for (const row of found.slice(0, 50)) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = row.url; img.alt = ""; img.loading = "lazy";
    const title = document.createElement("strong");
    title.textContent = (row.station_names || []).join(" / ") || row.file;
    const detail = document.createElement("small");
    detail.textContent = `${(row.countries || []).join(" / ")} · ${row.station_id || row.file}`;
    const link = document.createElement("a");
    link.href = row.url; link.textContent = row.url;
    const button = document.createElement("button");
    button.type = "button"; button.textContent = "Copy logo URL";
    button.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(row.url); button.textContent = "Copied"; }
      catch { button.textContent = "Select and copy the address above"; }
    });
    li.append(img, title, detail, link, document.createElement("br"), button);
    results.append(li);
  }
}
input.addEventListener("input", render);
fetch("manifest.json").then(response => {
  if (!response.ok) throw new Error("Index unavailable");
  return response.json();
}).then(manifest => {
  const coverage = manifest.coverage;
  const line = document.querySelector("#coverage");
  if (line) {
    line.textContent = coverage && coverage.total != null
      ? `${coverage.mirrored} station logos hosted (${coverage.total} in catalog).`
      : `${(manifest.stations || []).length} station logos hosted.`;
  }
  const combined = manifest.stations || [];
  stations = combined.map(row => ({
    ...row,
    url: new URL(row.file, location.href).href,
    search: fold([...(row.station_names || []), ...(row.countries || []), row.station_id || "", row.file].join(" ")),
  }));
  input.disabled = false;
  render();
}).catch(() => { statusLine.textContent = "The index could not be loaded. Please try again later, or download index.csv."; });

/**
 * Badgester extension extractor.
 *
 * `extractJobFromPage` is injected into the tab the user is viewing via
 * chrome.scripting.executeScript under the activeTab permission — it runs
 * ONLY when the user clicks the extension and presses "Read this page".
 * It must stay fully self-contained (injected functions are serialized,
 * closures do not survive) and generic: schema.org JobPosting JSON-LD
 * first, then visible DOM text. No site-specific branding or selectors
 * for any particular job board, no network calls, no form interaction.
 *
 * Field caps mirror EXTENSION_CAPS in src/lib/extension.ts; the server
 * re-validates everything regardless.
 */
function extractJobFromPage() {
  "use strict";
  var CAPS = { title: 160, company: 160, location: 160, description: 8000 };

  function clean(value, max) {
    if (typeof value !== "string") return "";
    var text = value
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text.slice(0, max).trim();
  }

  function textOf(el) {
    return el ? clean(el.innerText || el.textContent || "", CAPS.description) : "";
  }

  function firstText(selectors, max) {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      var value = el ? clean(el.innerText || el.textContent || "", max) : "";
      if (value) return value;
    }
    return "";
  }

  function metaContent(selector) {
    var el = document.querySelector(selector);
    return el ? clean(el.getAttribute("content") || "", CAPS.title) : "";
  }

  function nodesOf(value, out) {
    if (Array.isArray(value)) {
      value.forEach(function (v) { nodesOf(v, out); });
    } else if (value && typeof value === "object") {
      out.push(value);
      if (value["@graph"]) nodesOf(value["@graph"], out);
    }
    return out;
  }

  function fromJsonLd() {
    var blocks = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < blocks.length; i++) {
      var parsed;
      try {
        parsed = JSON.parse(blocks[i].textContent || "");
      } catch (e) {
        continue;
      }
      var nodes = nodesOf(parsed, []);
      for (var j = 0; j < nodes.length; j++) {
        var node = nodes[j];
        var types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
        if (types.indexOf("JobPosting") === -1) continue;
        var org = node.hiringOrganization;
        var company =
          typeof org === "string" ? org : org && typeof org.name === "string" ? org.name : "";
        var location = "";
        var loc = Array.isArray(node.jobLocation) ? node.jobLocation[0] : node.jobLocation;
        if (typeof loc === "string") location = loc;
        else if (loc && typeof loc === "object") {
          var address = loc.address;
          if (typeof address === "string") location = address;
          else if (address && typeof address === "object") {
            location = [address.addressLocality, address.addressRegion, address.addressCountry]
              .map(function (p) {
                return typeof p === "string" ? p : p && typeof p.name === "string" ? p.name : "";
              })
              .filter(Boolean)
              .join(", ");
          }
          if (!location && typeof loc.name === "string") location = loc.name;
        }
        if (!location && node.jobLocationType === "TELECOMMUTE") location = "Remote";
        var job = {
          title: clean(node.title, CAPS.title),
          company: clean(company, CAPS.company),
          location: clean(location, CAPS.location),
          description: clean(node.description, CAPS.description),
        };
        if (job.title) return job;
      }
    }
    return {};
  }

  var job = fromJsonLd();

  if (!job.title) {
    job.title =
      firstText(["h1"], CAPS.title) ||
      metaContent('meta[property="og:title"]') ||
      clean(document.title.replace(/\s*[|–—-]\s*[^|–—-]*$/, ""), CAPS.title);
  }
  if (!job.company) {
    job.company =
      firstText(
        [
          '[itemprop="hiringOrganization"]',
          '[data-testid*="company" i]',
          '[class*="company" i] a',
          '[class*="company" i]',
          '[class*="employer" i]',
        ],
        CAPS.company,
      ) || metaContent('meta[property="og:site_name"]');
  }
  if (!job.location) {
    job.location = firstText(
      [
        '[itemprop="jobLocation"]',
        '[data-testid*="location" i]',
        '[class*="location" i]',
      ],
      CAPS.location,
    );
  }
  if (!job.description) {
    var main =
      document.querySelector('[itemprop="description"]') ||
      document.querySelector("main") ||
      document.querySelector("article") ||
      document.body;
    job.description = textOf(main);
  }

  return {
    title: job.title || "",
    company: job.company || "",
    location: job.location || "",
    description: job.description || "",
    url: window.location.href,
  };
}

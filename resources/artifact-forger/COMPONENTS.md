# Artifact components (`contract:artifact-forger` v4)

Signatures the agent writes itself; the template owns the CSS and behaviour. Print: `node scripts/forge.mjs components`.

| selector | purpose | required children or attributes |
|---|---|---|
| `.card` `.btn` | dashboard surface/button | `<main class="max-w-7xl mx-auto p-6 space-y-6">…</main>` = dashboard body; cards take `p-4` |
| `.doc` `.doc-toc` `.doc-body` | document layout | empty `<nav class="doc-toc"></nav>`, then `<article class="doc-body">…</article>` |
| `header.doc-cover` | cover/hero | first child of `.doc`: `p.cover-eyebrow`, `.cover-title`, `p.cover-subtitle`, `dl.cover-meta` |
| `.callout` `.callout-label` | boxed aside | lucide `<i data-lucide>` + `<div><span class="callout-label">Label</span>text</div>` |
| `.doc-table` | data table | `<thead>`+`<tbody>`; `td.num`; `data-filterable` search; `data-dataset` toggles/summaries |
| `pre.doc-code` | code block; copy button auto | `<code>`; `data-name="file.ext"`, `data-lang` (hljs), `data-playground` (worker) |
| `figure.doc-figure` | numbered figure | `<figcaption>Fig. N — caption</figcaption>`; then a stage, `<svg>`/`<img>` |
| `.spec-meta` | spec header | `<dl>` of `<div><dt>Label</dt><dd>Value</dd></div>` |
| `ol.steps` | numbered procedure | `> li`; `is-done`/`is-current`/`is-pending` |
| `ul.checklist` | checkbox list | `li > input[type="checkbox"]` + text |
| `.prereq` | prereq chip | `<span>` + lucide `<i>` + text |
| `.pros-cons` | pros / cons columns | `<div><h4>Pros</h4><ul>…</ul></div>` ×2 |
| `.milestone` `.ms-meta` | roadmap milestone | `h3` + `.ms-meta` (badge, `.ms-date`, owner); states as `ol.steps` |
| `.diff-pair` | before/after code | `<div><span class="diff-label">Before</span><pre class="doc-code">…</pre></div>` ×2 |
| `.changelog-list` | changelog list | `li` with `.cl-version`, `.cl-date`, inner `<ul>` |
| `.doc-landscape` | landscape print sheet | wraps one wide table/figure |
| `.doc-footer` | source-of-truth line | last block of `article.doc-body`; `forge check` rejects a `.doc` without it |
| `.diagram-stage` | Mermaid holder (zoom/copy/export) | `#mermaid-<diagram id>`: `<div id="mermaid-<id>"></div>`, one per `spec.diagrams` key; no holder, no diagram |
| `webgl-stage` `WEBGL_SCENES` | three.js scene | `data-scene="<key>"` -> `{ setup, frame, onTheme, onResize, dispose }`; canvas is the kit's |
| `graph-stage` `GRAPHS` | cytoscape graph | `data-graph="<key>"` -> `{ elements, layout }` |
| `sm-sim` `SM_SIMS` | state machine | `data-sim="<key>"` -> `{ initial, states, transitions }` |
| `.param-panel` `data-param` `onParams` | what-if controls | `<label><input data-param="key"></label>`; author `window.onParams(values, panel)` |
| `geo-stage` `data-embed` `data-values` `data-points` | map | `data-embed` = id of a TopoJSON `<script type="application/json">`; `data-values`/`data-points` name `REGION_VALUES`/`MAP_POINTS`, assigned as globals (`REGION_VALUES = {…}` or `window.REGION_VALUES = …`), never `const`/`let`: the kit reads `window[name]` |

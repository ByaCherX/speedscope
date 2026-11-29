# 🔬 speedscope

> [!IMPORTANT]
> This is a customized fork of [jlfwong/speedscope](https://github.com/jlfwong/speedscope) tailored for personal profiling workflows.
>
> **Added in this fork:**
> - **Pyinstrument-style Call Tree view** as the default view, with hotspot heat coloring, collapsible frames, `<1%` low-weight grouping, and app vs. library filtering.
> - **Dark-first UI refresh** with a Pyinstrument-inspired dark slate theme by default and Light / Dark / System theme switching across all views.
> - **Source Code Performance Panel (local dev server only)** in Call Tree view, mapping profiled frames to local project files and displaying line-level performance costs.

A fast, interactive web-based viewer for performance profiles. Supports import from a variety of profiles in a variety of languages (JS, Ruby, Python, Go & more). Try the upstream hosted version here: https://www.speedscope.app

Given raw profiling data, speedscope allows you to interactively explore the data to get insight into what's slow in your application, or allocating all the memory, or whatever data is represented in the profiling data.

![Example Profile](https://user-images.githubusercontent.com/150329/40900669-86eced80-6781-11e8-92c1-dc667b651e72.gif)

[0]: https://en.wikipedia.org/wiki/Profiling_(computer_programming)#Statistical_profilers
[1]: https://github.com/brendangregg/FlameGraph

# Supported file formats

speedscope is designed to ingest profiles from a variety of different profilers for different programming languages & environments. Click the links below for documentation on how to import from a specific source.

- JavaScript
  - [Importing from Chrome](https://github.com/jlfwong/speedscope/wiki/Importing-from-Chrome)
  - [Importing from Firefox](https://github.com/jlfwong/speedscope/wiki/Importing-from-Firefox)
  - [Importing from Safari](https://github.com/jlfwong/speedscope/wiki/Importing-from-Safari)
  - [Importing from Node.js](https://github.com/jlfwong/speedscope/wiki/Importing-from-Node.js)
  - [Importing from Hermes (for React Native)](https://github.com/jlfwong/speedscope/wiki/Importing-from-Hermes)
- Ruby
  - [Importing from stackprof](https://github.com/jlfwong/speedscope/wiki/Importing-from-stackprof-(ruby))
  - [Importing from rbspy](https://github.com/jlfwong/speedscope/wiki/Importing-from-rbspy-(ruby))
  - [Importing from ruby-prof](https://github.com/jlfwong/speedscope/wiki/Importing-from-ruby-prof)
- Python
  - [Importing from py-spy](https://github.com/jlfwong/speedscope/wiki/Importing-from-py-spy-(python))
  - [pyspeedscope](https://github.com/windelbouwman/pyspeedscope)
  - [Importing from Austin](https://github.com/P403n1x87/austin-python#format-conversion)
  - [Importing from pyinstrument](https://github.com/jlfwong/speedscope/wiki/Importing-from-pyinstrument-(python))
- PHP
  - [Importing from phpspy or sj-i/php-profiler](https://github.com/sj-i/php-profiler/pull/101)
- Go
  - [Importing from pprof](https://github.com/jlfwong/speedscope/wiki/Importing-from-pprof-(go))  
- Rust
  - [flamescope](https://github.com/coolreader18/flamescope)
- Java
  - [Importing from async‐profiler (Java)
](https://github.com/jlfwong/speedscope/wiki/Importing-from-async%E2%80%90profiler-(Java))
  - [Importing from Java Flight Recorder](https://github.com/jlfwong/speedscope/wiki/Importing-from-Java-Flight-Recorder)
- Erlang/Elixir
  - [eflambe](https://github.com/Stratus3D/eflambe)
- Native code
  - [Importing from Instruments.app](https://github.com/jlfwong/speedscope/wiki/Importing-from-Instruments.app) (macOS)
  - [Importing from `perf`](https://github.com/jlfwong/speedscope/wiki/Importing-from-perf-(linux)) (linux)
- [Importing from .NET Core](https://github.com/jlfwong/speedscope/wiki/Importing-from-.NET-Core)
- [Importing from GHC (Haskell)](https://github.com/jlfwong/speedscope/wiki/Importing-from-Haskell)
- [Importing from custom sources](https://github.com/jlfwong/speedscope/wiki/Importing-from-custom-sources)

Contributions to add support for additional formats are welcome! See issues with the ["import source" tag](https://github.com/jlfwong/speedscope/issues?q=is%3Aissue+is%3Aopen+label%3A%22import+source%22).
# Usage

Visit https://www.speedscope.app, then either browse to find a profile file or drag-and-drop one onto the page. The profiles are not uploaded anywhere -- the application is totally in-browser.

## Command line usage

For offline use, or convenience in the terminal, you can also install speedscope
via npm:

    npm install -g speedscope

Invoking `speedscope /path/to/profile` will load speedscope in your default browser.

## Importing via URL

To load a specific profile by URL, you can append a hash fragment like `#profileURL=[URL-encoded profile URL]&title=[URL-encoded custom title]`. Note that the server hosting the profile must have CORS configured to allow AJAX requests from speedscope.

## Fork Highlights

- **Pyinstrument-Style Call Tree View (Default)**: Collapsible/expandable call tree with a top summary bar (Duration, Active, Samples, Frames), `Time` / `%` display toggle, hotspot heat coloring (`>=60%` red, `>=20%` yellow, `>=5%` green), automatic grouping of `<1%` low-weight frames behind clickable `"N frames hidden"` pills, and app vs. library frame dimming with a `Hide Libs` filter.
- **Dark-First Theme & Refreshed UI**: Pyinstrument-inspired dark slate theme as default with Light / Dark / System theme switching applied consistently across Call Tree, Time Order, Left Heavy, and Sandwich views.
- **Source Code Performance Panel (Local Dev Server Only)**:
  - Available **only** when running via the local dev server (`yarn serve`); completely hidden in hosted web deployments and `file://` standalone builds.
  - Configure the target project directory at startup or change it at runtime from the right-hand Source panel (persisted in `localStorage`):
    ```bash
    yarn serve --source-root /path/to/your/project
    # or via environment variable
    SPEEDSCOPE_SOURCE_ROOT=/path/to/your/project yarn serve
    ```
  - Includes read-only localhost (`127.0.0.1`) indexing with path-traversal/symlink protection; multi-layer file and symbol resolution (longest path-suffix matching for Docker/Windows/relative paths, fallback symbol definition search, and a multi-candidate switcher); hybrid line-level cost attribution (exact per-line frames, selected function header Total/Self, and heuristic direct child call-site attribution) across Python, JS/TS, Go, Rust, Java/Kotlin, C#, C/C++, Ruby, and PHP; zero-dependency syntax highlighting; and clickable call-site badges that expand and jump to child nodes in the Call Tree with `← Back` navigation history.

## Views

### 🌳 Call Tree
![Call Tree View](assets/CallTree_overview.png)

In the "Call Tree" view (the default in this fork), the profile is presented as a collapsible Pyinstrument-style hierarchy sorted by cost. You can toggle between absolute `Time` and `%` percentages, filter out library frames with `Hide Libs`, expand grouped `<1%` frames via `"N frames hidden"` pills, and—when running via the local dev server—inspect line-level performance costs in the right-hand Source Code panel.

### 🕰Time Order
![Detail View](assets/TimeOrder_overview.png)

In the "Time Order" view, call stacks are ordered left-to-right in the same order as they occurred in the input file, which is usually going to be the chronological order they were recorded in. This view is most helpful for understanding the behavior of an application over time, e.g. "first the data is fetched from the database, then the data is prepared for serialization, then the data is serialized to JSON". 

The horizontal axis represents the "weight" of each stack (most commonly CPU time), and the vertical axis shows you the stack active at the time of the sample. If you click on one of the frames, you'll be able to see summary statistics about it.


### ⬅️Left Heavy
![Left Heavy View](assets/LeftHeavy_overview.png)

In the "Left Heavy" view, identical stacks are grouped together, regardless of whether they were recorded sequentially. Then, the stacks are sorted so that the heaviest stack for each parent is on the left -- hence "left heavy". This view is useful for understanding where all the time is going in situations where there are hundreds or thousands of function calls interleaved between other call stacks.

### 🥪 Sandwich
![Sandwich View](assets/Sandwich_overview.png)

The Sandwich view is a table view in which you can find a list of all functions and their associated times. You can sort by self time or total time.
It's called "Sandwich" view because if you select one of the rows in the table, you can see flamegraphs for all the callers and callees of the selected
row.


## Navigation

Once a profile has loaded, the main view is split into two: the top area is the "minimap", and the bottom area is the "stack view".

### Minimap Navigation

* Scroll on either axis to pan around
* Click and drag to narrow your view to a specific range

### Stack View Navigation

* Scroll on either axis to pan around
* Pinch to zoom
* Hold Cmd+Scroll to zoom
* Double click on a frame to fit the viewport to it
* Click on a frame to view summary statistics about it

### Keyboard Navigation

* `+`: zoom in
* `-`: zoom out
* `0`: zoom out to see the entire profile
* `w`/`a`/`s`/`d` or arrow keys: pan around the profile
* `1`: Switch to the "Call Tree" view
* `2`: Switch to the "Time Order" view
* `3`: Switch to the "Left Heavy" view
* `4`: Switch to the "Sandwich" view
* `r`: Collapse recursion in the flamegraphs
* `Cmd+S`/`Ctrl+S` to save the current profile
* `Cmd+O`/`Ctrl+O` to open a new profile
* `n`: Go to next profile/thread if one is available
* `p`: Go to previous profile/thread if one is available
* `t`: Open the profile/thread selector if available
* `Cmd+F`/`Ctrl+F`: to open search. While open, `Enter` and `Shift+Enter` cycle through results

## Contributing

Do you want to contribute to speedscope? Sweeeeet. Check out [CONTRIBUTING.md](./CONTRIBUTING.md) for instructions on setting up your dev environment.

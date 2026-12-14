# Kompakkt.Viewer

<p align="center">
    <img src="https://github.com/Kompakkt/Assets/raw/main/viewer-logo.png" alt="Kompakkt Logo" width="600">
</p>

Web Based 3D Viewer and 3D Annotation System.

## Requirements

- **[Bun](https://bun.sh/)** - runtime and package manager. `npm` / `yarn` / `pnpm` are **not** supported.

## Development setup

Clone the repository, then install the dependencies with Bun:

```bash
git clone https://github.com/Kompakkt/Viewer
cd Viewer
bun install
```

Shared code from upstream Kompakkt packages (`@kompakkt/common`, `@kompakkt/komponents`, `@kompakkt/plugins`, `@kompakkt/server-openapi`) is pulled in automatically as git-pinned npm dependencies.

Start the Angular dev server:

```bash
bun start
```

Navigate to `http://localhost:4200/viewer/`. The app will automatically reload if you change any of the source files.

### Selecting a backend

By default the viewer talks to the public Kompakkt server at `https://kompakkt.de/server/`. To point the viewer at a different backend (e.g. a locally running Kompakkt server), edit `src/environment.ts`:

```ts
export const environment = {
  server_url: 'https://kompakkt.de/server/',
  repo_url: 'https://kompakkt.de/',
};
```

Adjust `server_url` to the URL of the Kompakkt server you want the viewer to talk to, and `repo_url` to the corresponding Kompakkt.Repo instance.

## URL parameters

The viewer is configured through query parameters, e.g. `http://localhost:4200/viewer/?entity=<id>&mode=explore`.
They are read once, after the router's initial navigation has finished.

| Parameter                     | Values                                                         | Description                                                                                                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entity` (alias `model`)      | entity ID                                                      | Loads an entity from the backend.                                                                                                                                                                                                                                                         |
| `compilation`                 | compilation ID                                                 | Loads a compilation from the backend (together with `entity`: opens that entity of the compilation).                                                                                                                                                                                      |
| `mode`                        | `explore`, `annotation`, `open`, `upload`, `edit`, `iiif-demo` | UI mode. Without it, only the scene is shown. `upload`, `edit` and `annotation` (with `entity` or `compilation`) require a login. `iiif-demo` loads no entity and opens the IIIF import panel, which also exports an imported scene again.                                                |
| `quality`                     | `low` (default), `medium`, `high`, `raw`                       | Model resolution to load.                                                                                                                                                                                                                                                                 |
| `locale`                      | `en`, `de`, `fr`, `it`, `es`, `mn`                             | Initial UI language (default `en`, regional tags like `de-DE` work too); also the preferred language for multilingual IIIF texts.                                                                                                                                                         |
| `transparent`                 | any non-empty value                                            | Transparent background (e.g. for embedding).                                                                                                                                                                                                                                              |
| `manifest` (alias `document`) | URL of a IIIF Presentation 4.0 manifest                        | Imports the manifest's Scene (standalone mode). Takes precedence over all loading parameters above; `mode` still applies (e.g. `mode=annotation` opens the annotation editor with the IIIF export). The viewer keeps this parameter in sync with the manifest picked in the import panel. |
| `standalone`                  | any non-empty value                                            | Standalone mode without a backend: loads a model from `endpoint` and/or `resource`.                                                                                                                                                                                                       |
| `endpoint`, `resource`        | URL, path or Base64                                            | Standalone model: with both set, the model URL is `<endpoint>/<resource>`; otherwise the one that is set (Base64 is decoded).                                                                                                                                                             |
| `settings`, `annotations`     | URL, JSON file name relative to the endpoint, or Base64 JSON   | Standalone mode: entity settings and annotations for the model.                                                                                                                                                                                                                           |
| `minimal`                     | any non-empty value                                            | Standalone mode: hides the sidenav and the settings and annotation editors.                                                                                                                                                                                                               |

Examples:

```text
/viewer/?manifest=https://raw.githubusercontent.com/IIIF/3d/main/manifests/1_basic_model_in_scene/model_origin.json
/viewer/?mode=iiif-demo
/viewer/?standalone=true&endpoint=https://example.org/models&resource=model.glb&settings=settings.json
```

## IIIF Presentation API 4.0

The viewer imports 3D Scenes from IIIF 4.0 manifests (`?manifest=<URL>`, or the import panel in `?mode=iiif-demo`)
and exports 3D objects with their annotations as IIIF 4.0 manifests ("Export as IIIF 4.0 manifest" in the
annotations editor).

- **Code:** `src/app/iiif/`. The parser, the exporter and the placement math are Babylon-free; only
  `scene-builder.ts` builds the Babylon scene. Coordinate and placement conventions are documented in
  `coordinates.ts`, `placement.ts` and `canvas-placement.ts`.
- **Tests:** `bun run test`. The upstream example manifests are only tested when the submodule is initialized
  (`git submodule update --init demos/iiif-3d`); otherwise these tests are skipped.
- **Validation:** exported manifests pass the official [IIIF Presentation Validator](https://github.com/IIIF/presentation-validator)
  for version 4.0 (the IIIF 3D examples are checked with it, too). To check an export locally:
  `pip install git+https://github.com/IIIF/presentation-validator` and
  `iiif-validator validate --version 4.0 <manifest.json>`. The 4.0 schema requires an `id` on every
  SpecificResource; the export derives them from the annotation (`…/target`, `…/body`). In CI,
  `.github/workflows/iiif-validate.yml` validates sample exports (`bun run iiif:sample-exports`) and
  `src/assets/iiif-examples/` on every change to the IIIF code.
- **IDs:** the exported manifest ID is the viewer URL of the entity (`…/viewer/?entity=<id>`); all other IDs
  live under `…/viewer/iiif/<id>/…`. These URLs are not served (yet), so exported manifests cannot be
  dereferenced by their IDs. A comment keeps its Kompakkt id in its IDs (`…/comment/<id>`); comments of an
  imported scene, whose ids are URLs, are numbered by their position instead (`…/comment/1`).
- **Comments and cameras:** a comment points to its camera in two ways, both exported and both understood on
  import: a `scope` reference to the camera's painting annotation (as in the IIIF 3D examples; references to the
  camera resource are understood on import, too), and an `activating` annotation (target: the comment, body:
  the hidden camera annotation, `action: ["show", "enable", "select"]`) in the comments' AnnotationPage. On
  import, the `lookAt` of cameras and lights may reference a
  model or a comment annotation as well as a point; a comment camera without `lookAt` looks along its
  RotateTransforms (orbiting the point of its view ray nearest the comment), or at the comment without rotation.
- **Descriptive metadata:** the export writes the Manifest's `summary` (description), `metadata` (title, persons and
  institutions with their roles, type, discipline, tags, dimensions, creation, external identifiers and links,
  references, licence), `requiredStatement` (licence attribution) and `rights` (the licence as a Creative Commons
  or RightsStatements.org URI) from the entity's digital entity, fetched from the server if needed. Kompakkt
  stores no language for these texts, so values use `none`. Imported scenes keep the descriptive properties of
  their manifest (`summary`, `metadata`, `requiredStatement`, `rights`, `provider`, `homepage`, `seeAlso`,
  `thumbnail`) as they are. The info panel of the sidenav (ⓘ) shows these properties in the viewer's language:
  those of an imported manifest, or for a Kompakkt object those derived from its digital entity. HTML in values
  is shown as plain text.
- **Model placement:** the export writes where a model is actually displayed (after Kompakkt's auto-placement),
  not the raw entity settings.
- **Imported scenes** are exported with all their models, their Canvases (placed as in the imported manifest),
  their lights (as in the manifest; a `lookAt` annotation becomes a point) and the manifest's default camera as
  displayed, including an OrthographicCamera with its `viewHeight` and the other cameras of a Choice of cameras
  (sharing the default camera's position). Lights added in Kompakkt follow them.
- **Languages:** labels and multilingual comments (a `Choice` of TextualBodies with `language`) are shown in the
  viewer's language. An imported manifest keeps its labels and comment languages on export as long as the
  entity name and the comment texts are unchanged; texts written in Kompakkt are exported with the language
  `none`.
- **Lights:** Ambient, Point, Spot and Directional lights are exported with colour and intensity (clamped to
  0..1); Spot and Directional lights point along their rotation via `lookAt`, a Spot light's cone as IIIF's half
  angle. Kompakkt's Ambient light is hemispheric, which IIIF cannot express, so its direction is dropped.
- **Not exported:** the normal at the annotation point, the preview image, `validated`; Canvases, orthographic
  cameras and a Choice of cameras only exist for imported scenes.
- **External AnnotationPages** (referenced by `id` only) are loaded before parsing, for the Scene, the Manifest's
  `annotations` and Canvases; pages that fail to load are skipped with a warning, further pages (`next`) are not
  followed. The 4.0 schema only allows referenced pages in `annotations`; referenced `items` pages are loaded
  anyway, for robustness.
- **Own examples:** `src/assets/iiif-examples/` holds example manifests for features without an upstream example
  (listed under "Kompakkt Examples" in the import panel; the panel's examples are listed in
  `src/app/iiif/example-manifests.ts`). `kompakkt-exports/` holds manifests exported by the viewer
  from imported IIIF 3D examples (IDs rewritten from `localhost` to their raw GitHub URLs), for testing other
  viewers. Their IDs are raw GitHub URLs of `main` (`KOMPAKKT_EXAMPLES_BRANCH` in `example-manifests.ts` builds
  the panel's URLs of the same files). `src/assets/iiif-external-examples/` holds manifests provided by partners,
  kept as received (e.g. the interactive light switch); they are listed in the import panel, too, but not
  validated in CI (see the folder's README). `src/assets/iiif-interaction-examples/` holds Kompakkt's own
  interactive examples (the light switch with sound, with its two generated sounds, and the same on a timeline); their `List` bodies do not
  pass the validator (see below), so they are not validated in CI either.
- **Activating actions (import):** selecting a comment runs the `activating` annotations that target it, in
  document order: `show`/`hide` on a model or light painting annotation shows or hides it (painting annotations
  with `behavior: ["hidden"]` start hidden), a camera step links the camera to the comment. The automatic
  selection of the first comment after loading does not activate it. Imported scenes export their hidden models
  and lights (`behavior: ["hidden"]`) and these show/hide steps again, one `activating` annotation per step (the
  4.0 schema allows a single body). Kompakkt itself has no show/hide of its own.
- **Interactions (import):** an `activating` annotation that targets a model (clicking the model triggers it),
  has `behavior: ["disabled"]`, or uses `enable`, `disable`, `start`, `stop` or `reset` is interactive, as in the
  specification's light switch (`src/assets/iiif-external-examples/lightswitch/`). Interactions targeting a
  comment run when the comment is selected (also when it is selected again). `enable`/`disable` act on other
  activating annotations; the interactions a click runs are chosen before any of them runs, so two annotations
  that enable each other toggle on successive clicks. `start`/`stop`/`reset` act on the glTF animation named by
  an `AnimationSelector` (`value`); its `speed` (not in the 4.0 specification) plays it faster, or backwards if
  negative, from the current frame if it is running. Animations that are started this way do not autoplay on
  load. The body of an `activating` annotation may be a `List` of SpecificResources. The cursor is a pointer
  over models that trigger interactions. Imported scenes export their interactions again in the specification's
  form: one `activating` annotation per interaction, targeting its models and comments, with a `List` of steps
  as its body (including `behavior: ["disabled"]` and the `AnimationSelector`). The IIIF Presentation Validator
  does not accept `List` bodies yet, so exports with interactions fail validation on that point only.
- **Audio:** `AmbientAudio` (heard the same everywhere), `PointAudio` (from a point) and `SpotAudio` (from a point
  towards its `lookAt`, within its `angle`, a half angle as for a SpotLight) play their `Audio` source with
  their `volume`. Point and spot audio get quieter with the distance to the camera. `timeMode: "loop"` repeats
  the audio, otherwise it plays once. Audio that an interaction starts waits for it; other audio plays when the
  scene is shown. `start` plays audio from where it was stopped, `stop` pauses it, `reset` returns it to the
  beginning (`["reset", "start"]` replays it), and `hide`/`show` mute and unmute it (`behavior: ["hidden"]`
  audio plays muted until shown). Browsers only play audio after the user has interacted with the page:
  until then, Babylon's audio engine (AudioEngineV2) shows its unmute button, and any click on the page unlocks it. Audio that cannot be loaded or decoded stays silent, with a warning in the console naming its URL and the reason. A position may also be
  given as a Scene URL fragment (`scene#x,y,z`). Audio may be placed in time (see **Timeline**). Imported scenes export their audio emitters
  again, with the audio steps of their interactions.
- **Timeline:** a Scene with a `duration` (seconds) plays on a timeline, with a player bar (play/pause, stop,
  position) at the bottom of the scene. Models, lights, audio and comments whose target has a `t=start,end`
  (a Scene URL fragment `scene#t=…` or a temporal `FragmentSelector`) are only present during that
  interval; `t=start` lasts until the end. Audio plays from its beginning when its interval starts
  (`timeMode: "loop"` repeats it, otherwise it ends with its file or the interval; `"scale"` is treated as
  `"trim"`). An `activating` annotation that targets `scene#t=…` runs when the playhead reaches its start,
  with the same actions as a click. Seeking computes the state at that time from the start, so it is
  the same as playing there; it sets everything the timeline controls (presence, timed interactions and
  the animations and sounds they start) to its state at that time, while effects of clicks on other
  animations or sounds are left as they are. Pause and play also return the animations and sounds the
  timeline drives to their timeline position. Selecting a comment whose PointSelector has an `instant` (or whose target
  has a `t=`) moves the playhead there. A `t=` in a Scene without `duration`, or outside it, is reported
  in the console. Imported scenes export their timing again. Cameras and Canvases are not placed in time.
  The timing of an imported scene is edited in the Sequence Editor (Animations panel, in
  annotation mode): its sequence "IIIF timeline" has one row per model, light, audio, comment and
  timed interaction, a spacer up to the start and then the item, in seconds. Select an item or
  spacer and edit it (start, end, always present, comment time and interval, when an interaction
  runs); the duration, "Reset to manifest" and "Remove timeline" are in its toolbar, and a scene
  without a duration gets one with "Add timeline". Edits apply at once and are exported. While the
  Sequence Editor shows the IIIF timeline, its play, pause and stop drive the scene's timeline and
  the player bar is hidden.
- **Comments on a model:** a comment whose target is a painting annotation (instead of a point) is anchored on
  the model's surface seen from the front, at the centre of its bounding box, and viewed from the front. It is
  exported targeting the model again, unless it was moved in Kompakkt. Comment
  bodies may be a `List` (e.g. of a `Choice`, as written by Voyager). A comment's view keeps at least 1 unit of
  distance only for scenes of human size; small objects are viewed closer.
- **Default camera:** without a camera in the manifest, the scene is viewed from the front (+z), far enough
  away for its bounding sphere to fit.
- **Not supported on import:** nested Scenes, `exclude` and several Scenes per manifest (only the first is
  loaded) are skipped with a warning in the console. WKT and PolygonZ shapes of comments are shown as a point at their centre.

## Build

Run `bun run build` to build the project. The build artifacts will be stored in the `dist/viewer/` directory.

## Running the full stack

This repository only contains the Viewer frontend. To run Viewer, Repo and Server together (with all required supporting services such as Redis, Sonic and MongoDB), use the [Kompakkt/Mono](https://github.com/Kompakkt/Mono) environment.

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

| Parameter | Values | Description |
|---|---|---|
| `entity` (alias `model`) | entity ID | Loads an entity from the backend. |
| `compilation` | compilation ID | Loads a compilation from the backend (together with `entity`: opens that entity of the compilation). |
| `mode` | `explore`, `annotation`, `open`, `upload`, `edit`, `iiif-demo` | UI mode. Without it, only the scene is shown. `upload`, `edit` and `annotation` (with `entity` or `compilation`) require a login. `iiif-demo` loads no entity and opens the IIIF import panel. |
| `quality` | `low` (default), `medium`, `high`, `raw` | Model resolution to load. |
| `transparent` | any non-empty value | Transparent background (e.g. for embedding). |
| `manifest` (alias `document`) | URL of a IIIF Presentation 4.0 manifest | Imports the manifest's Scene (standalone mode). Takes precedence over all loading parameters above. The viewer keeps this parameter in sync with the manifest picked in the import panel. |
| `standalone` | any non-empty value | Standalone mode without a backend: loads a model from `endpoint` and/or `resource`. |
| `endpoint`, `resource` | URL, path or Base64 | Standalone model: with both set, the model URL is `<endpoint>/<resource>`; otherwise the one that is set (Base64 is decoded). |
| `settings`, `annotations` | URL, JSON file name relative to the endpoint, or Base64 JSON | Standalone mode: entity settings and annotations for the model. |

Examples:

```text
/viewer/?manifest=https://raw.githubusercontent.com/IIIF/3d/main/manifests/1_basic_model_in_scene/model_origin.json
/viewer/?mode=iiif-demo
/viewer/?standalone=true&endpoint=https://example.org/models&resource=model.glb&settings=settings.json
```

## Build

Run `bun run build` to build the project. The build artifacts will be stored in the `dist/viewer/` directory.

## Running the full stack

This repository only contains the Viewer frontend. To run Viewer, Repo and Server together (with all required supporting services such as Redis, Sonic and MongoDB), use the [Kompakkt/Mono](https://github.com/Kompakkt/Mono) environment.

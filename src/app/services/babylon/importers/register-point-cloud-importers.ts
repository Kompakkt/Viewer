import { RegisterSceneLoaderPlugin } from '@babylonjs/core';
import type { CopcImporter } from './copc/copc-importer';
import type { EptImporter } from './ept/ept-importer';

/**
 * Registers the point cloud importers by their metadata only. The importer
 * modules (copc, laz-perf and their worker pools) are fetched the first time a
 * point cloud is loaded. Babylon calls createPlugin for every load, so each
 * importer is created once and reused, which keeps its worker pool alive
 * instead of starting new workers per load.
 */
export const registerPointCloudImporters = () => {
  let copc: Promise<CopcImporter> | undefined;
  let ept: Promise<EptImporter> | undefined;

  RegisterSceneLoaderPlugin({
    name: 'CopcImporter',
    extensions: {
      '.laz': { isBinary: true },
      '.copc': { isBinary: true },
      '.copc.laz': { isBinary: true },
    },
    createPlugin: () => (copc ??= import('./copc/copc-importer').then(m => new m.CopcImporter())),
  });

  RegisterSceneLoaderPlugin({
    name: 'CopcImporter',
    extensions: {
      '.json': { isBinary: false },
      'ept.json': { isBinary: false },
    },
    createPlugin: () => (ept ??= import('./ept/ept-importer').then(m => new m.EptImporter())),
  });
};

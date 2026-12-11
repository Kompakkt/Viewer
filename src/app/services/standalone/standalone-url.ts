import { decodeBase64, decodeURIUntilStable, isBase64 } from '../../helpers/base64-helper';

/**
 * URL of the standalone model from the `endpoint` and `resource` query parameters: with both set,
 * `<endpoint>/<resource>` (both URI-decoded); otherwise the one that is set, Base64-decoded if it
 * is Base64. Undefined if neither is set.
 */
export const resolveStandaloneModelUrl = (
  endpoint: string | undefined,
  resource: string | undefined,
): string | undefined => {
  if (endpoint && resource) {
    return `${decodeURIUntilStable(endpoint)}/${decodeURIUntilStable(resource)}`;
  }
  const single = endpoint || resource;
  if (!single) return undefined;
  return isBase64(single) ? decodeBase64(single) : single;
};

/** The directory of a model URL, against which relative settings and annotation files resolve. */
export const directoryOf = (url: string) => url.split('/').slice(0, -1).join('/');

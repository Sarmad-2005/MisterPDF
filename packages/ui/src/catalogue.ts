/**
 * Where components get their words — UI-11, MNT-04.
 *
 * A component takes a `StringId` and never a sentence. This is the piece that turns one
 * into text, and the only reason it is a context rather than a direct call to `renderString`
 * with the English catalogue is UI-11: Urdu has to be addable without a code change. A
 * component that imported `en` would make that false, however complete the catalogue was.
 *
 * English is the default value, so a route that provides nothing still renders, and adding a
 * language means adding a catalogue file and one provider — no component touched.
 */

import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { en, renderString, type StringCatalogue, type StringId, type StringParams } from '@misterpdf/core';

/** The catalogue in force. English until a route says otherwise. */
export const CatalogueContext = createContext<StringCatalogue>(en);

/** Look up a string by identifier. */
export type TextRenderer = (id: StringId, params?: StringParams) => string;

/** The renderer for the catalogue in force. */
export function useText(): TextRenderer {
  const catalogue = useContext(CatalogueContext);
  return (id: StringId, params?: StringParams): string => renderString(catalogue, id, params);
}

/**
 * The catalogue in force, for the few components that build a phrase from several entries —
 * a list of format names, say — rather than rendering one.
 */
export function useCatalogue(): StringCatalogue {
  return useContext(CatalogueContext);
}

/**
 * Embedding-scheme constants shared by the document indexer, the query side, and the reconcile path.
 *
 * bge-small-en-v1.5 is an ASYMMETRIC retrieval model: documents and queries must be embedded with
 * distinct instruction prefixes or recall degrades badly. These prefixes (and the body-cleaning that
 * precedes them) define the on-disk vector geometry, so any change here changes every vector. The
 * `EMBED_SCHEME_VERSION` marker is folded into embed_state so an existing index is rebuilt/re-embedded
 * whenever the prefixing or cleaning scheme changes — mixing prefixed and unprefixed vectors in one
 * index corrupts similarity.
 *
 * Prefixes apply ONLY to the transformers (bge) backend. The hash fallback is order/prefix-insensitive
 * (prefixing is harmless but pointless there), so we gate cleanly on backend at the call sites.
 */
export const DOC_EMBED_PREFIX = 'Represent the following email for retrieval: '
export const QUERY_EMBED_PREFIX = 'Represent the question for retrieval: '

/**
 * Bump when the doc/query prefix OR the body-cleaning logic changes, to force a re-index of existing
 * vectors via reconcileEmbedBackend(). v1 = BGE asymmetric prefixes + stripQuotedAndSignature cleaning.
 */
export const EMBED_SCHEME_VERSION = 1

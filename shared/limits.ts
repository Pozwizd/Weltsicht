/** Shared limits that repeat across the server, shared code and the UI. */
/** Maximum characters of a single step output or context. */
export const STEP_TEXT_CHARS = 100_000;
/** Maximum characters of a run or turn input. */
export const RUN_INPUT_CHARS = 20_000;
/** Maximum characters of agent or session instructions. */
export const INSTRUCTIONS_CHARS = 20_000;
/** Maximum characters of a model id. */
export const MODEL_ID_CHARS = 150;
/** Maximum characters of a title or label. */
export const TITLE_CHARS = 120;
/** Maximum executed steps in one run. */
export const STEPS_PER_RUN = 200;
/** Timeout of one external memory HTTP call. */
export const MEMORY_TIMEOUT_MS = 8_000;
/** Maximum characters of a query sent to external memory. */
export const MEMORY_QUERY_CHARS = 2_000;

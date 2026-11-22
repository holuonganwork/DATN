import type { AppState } from "./types";

export const createInitialState = (): AppState => ({
  organizations: [],
  courses: [],
  learners: [],
  batches: [],
  credentials: [],
  events: [],
});

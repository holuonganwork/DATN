import type { AppState, PaginationMeta } from "./types";

export const DEFAULT_PAGE_SIZE = 20;

export const emptyPagination = (pageSize = DEFAULT_PAGE_SIZE): PaginationMeta => ({
  page: 1,
  pageSize,
  total: 0,
});

export const createInitialState = (): AppState => ({
  issuanceMode: "OFF_CHAIN",
  organizations: [],
  courses: [],
  learners: [],
  batches: [],
  credentials: [],
  events: [],
  walletsByOrgId: {},
  pagination: {
    batches: emptyPagination(),
    credentials: emptyPagination(),
    learners: emptyPagination(),
    courses: emptyPagination(),
    events: emptyPagination(),
  },
});
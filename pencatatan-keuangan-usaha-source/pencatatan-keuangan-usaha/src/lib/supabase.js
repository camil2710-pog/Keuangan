import { createClient } from '@supabase/supabase-js';

const url = import.meta.env?.VITE_SUPABASE_URL || '';
const anonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';

function createDummyQueryBuilder() {
  const emptyResult = Promise.resolve({ data: [], error: null });
  const builder = {
    select: () => builder,
    insert: () => builder,
    update: () => builder,
    upsert: () => builder,
    delete: () => builder,
    eq: () => builder,
    neq: () => builder,
    gt: () => builder,
    gte: () => builder,
    lt: () => builder,
    lte: () => builder,
    like: () => builder,
    ilike: () => builder,
    in: () => builder,
    order: () => builder,
    limit: () => builder,
    range: () => builder,
    single: () => Promise.resolve({ data: null, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: emptyResult.then.bind(emptyResult),
    catch: emptyResult.catch.bind(emptyResult),
    finally: emptyResult.finally.bind(emptyResult),
  };
  return builder;
}

const fallbackClient = {
  auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    getUser: async () => ({ data: { user: null }, error: null }),
    onAuthStateChange: (_event, _cb) => ({
      data: {
        subscription: {
          unsubscribe: () => {},
        },
      },
    }),
    signInWithPassword: async () => ({
      data: { user: null, session: null },
      error: null,
    }),
    signUp: async () => ({
      data: { user: null, session: null },
      error: null,
    }),
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    updateUser: async () => ({ data: { user: null }, error: null }),
    signOut: async () => ({ error: null }),
  },
  from: (_table) => createDummyQueryBuilder(),
  channel: (_name) => ({
    on: function () {
      return this;
    },
    subscribe: () => ({ unsubscribe: () => {} }),
  }),
  removeChannel: async () => {},
};

export const supabase =
  url && anonKey ? createClient(url, anonKey) : fallbackClient;

export function isSupabaseConfigured() {
  return Boolean(url && anonKey);
}
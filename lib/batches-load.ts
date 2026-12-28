// A gym's batches, archived ones included. Read page by page: the database gives at most 1,000 rows a read, and a
// batch past that would be missing without an error (28 Dec: QA Dojo on dev had 1,007, nearly all archived).
import type { SupabaseClient } from '@supabase/supabase-js'
import { type Batch, BATCH_COLUMNS } from './batches'
import { readAllRows } from './read-all'

export const loadBatches = (supabase: SupabaseClient, companyId: string) =>
  readAllRows<Batch>((from, to) => supabase.from('batches').select(BATCH_COLUMNS).eq('company_id', companyId).order('id').range(from, to))

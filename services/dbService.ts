
import { createClient } from '@supabase/supabase-js';
import { CLOUD_SYNC_ENABLED, CreditCard, ChatMessage } from '../types';

// Re-exported for existing callers/docs; the flag itself is defined in
// types.ts so reading it does not pull the Supabase client into the
// initial bundle. This module is dynamically imported on demand.
export { CLOUD_SYNC_ENABLED };

/**
 * Cloud sync is DISABLED until it is backed by real authentication.
 *
 * The old flow identified a user by email address alone, with no sign-in.
 * For that to work, the Supabase `user_profiles` table must allow the
 * public anon role to read/upsert/delete rows by email — which means
 * anyone who knows (or guesses) an email could read, overwrite or delete
 * that person's wallet and chat history. The anon key below is publishable
 * by design; row-level security tied to an authenticated user
 * (`auth.uid()`) is what must protect the data.
 *
 * To re-enable safely (see docs/SECURITY-SETUP.md):
 *   1. Add Supabase Auth sign-in (e.g. email OTP) and a `user_id` column.
 *   2. Enable RLS with per-operation policies `to authenticated`
 *      using `(select auth.uid()) = user_id`.
 *   3. Only then set CLOUD_SYNC_ENABLED to true and key rows by user_id.
 *
 * deleteUserData intentionally stays callable while sync is off so that
 * "Reset App" can still remove cloud data synced before this change.
 */
const SUPABASE_URL: string = 'https://rwjigznwlfuohoegakpk.supabase.co';
const SUPABASE_KEY: string = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ3amlnem53bGZ1b2hvZWdha3BrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njg2MzUxNTIsImV4cCI6MjA4NDIxMTE1Mn0.UNPrybuuku8AJw8Grp5_G2pP043fce46BUXIBraYAnA';

export const isSupabaseConfigured = 
  SUPABASE_URL !== 'https://your-project.supabase.co' && 
  SUPABASE_KEY !== 'your-anon-key';

const supabase = isSupabaseConfigured ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

export interface UserData {
  email: string;
  cards: CreditCard[];
  messages: ChatMessage[];
}

export const syncUserData = async (email: string, cards: CreditCard[], messages: ChatMessage[]): Promise<boolean> => {
  if (!CLOUD_SYNC_ENABLED || !supabase) return false;

  try {
    const { error } = await supabase
      .from('user_profiles')
      .upsert({ 
        email, 
        cards, 
        messages, 
        updated_at: new Date().toISOString() 
      }, { onConflict: 'email' });

    if (error) throw error;
    return true;
  } catch (err) {
    console.warn("Cloud sync failed:", err);
    return false;
  }
};

export const fetchUserData = async (email: string): Promise<UserData | null> => {
  if (!CLOUD_SYNC_ENABLED || !supabase) return null;

  try {
    const { data, error } = await supabase
      .from('user_profiles')
      .select('cards, messages')
      .eq('email', email)
      .single();

    if (error && error.code !== 'PGRST116') throw error;
    
    if (data) {
      return {
        email,
        cards: data.cards || [],
        messages: data.messages || []
      };
    }
    return null;
  } catch (err) {
    console.warn("Cloud fetch failed:", err);
    return null;
  }
};

export const deleteUserData = async (email: string): Promise<boolean> => {
  if (!supabase) return false;

  try {
    const { error } = await supabase
      .from('user_profiles')
      .delete()
      .eq('email', email);

    if (error) throw error;
    return true;
  } catch (err) {
    console.error("Failed to delete user data:", err);
    return false;
  }
};

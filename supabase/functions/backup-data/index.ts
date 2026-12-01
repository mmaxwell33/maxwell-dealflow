// Maxwell DealFlow CRM — backup-data edge function (REFINED)
//
// What changed vs. the original:
//   • GMAIL_USER no longer has a hardcoded 'maxwelldelali22@gmail.com'
//     fallback. If the secret isn't set the function returns 500 with
//     a clear message — no "silent send to the wrong mailbox" risk.
//   • Backup email now goes to AGENT_EMAIL (if set) so the login address
//     and the backup recipient can be different if that ever matters.
//     Falls back to GMAIL_USER, which preserves today's behaviour.
//
// Required Supabase secrets (no change in count):
//   GMAIL_USER            — the Gmail account that sends the backup
//   AGENT_EMAIL           — where to deliver the backup (optional; defaults to GMAIL_USER)
//   GMAIL_CLIENT_ID       — OAuth client
//   GMAIL_CLIENT_SECRET   — OAuth secret
//   GMAIL_REFRESH_TOKEN   — OAuth refresh token
//   SUPABASE_SERVICE_ROLE_KEY — used to bypass RLS while reading everything to back up

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { secretKey } from '../_shared/keys.ts';
import { requireScheduler } from '../_shared/scheduler-only.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  // Only the database scheduler may run this (migration 136, _shared/scheduler-only.ts)
  const denied = await requireScheduler(req);
  if (denied) return denied;
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL    = Deno.env.get('SUPABASE_URL') || '';
    const SERVICE_KEY     = secretKey() || '';
    const GMAIL_USER      = Deno.env.get('GMAIL_USER');
    const AGENT_EMAIL     = Deno.env.get('AGENT_EMAIL') || GMAIL_USER;
    const CLIENT_ID       = Deno.env.get('GMAIL_CLIENT_ID');
    const CLIENT_SECRET   = Deno.env.get('GMAIL_CLIENT_SECRET');
    const REFRESH_TOKEN   = Deno.env.get('GMAIL_REFRESH_TOKEN');

    if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY not set');
    if (!GMAIL_USER)  throw new Error('GMAIL_USER not set');
    if (!AGENT_EMAIL) throw new Error('AGENT_EMAIL not set');
    if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) throw new Error('Gmail secrets not set');

    const db = createClient(SUPABASE_URL, SERVICE_KEY);

    // Boardroom session 11 (2026-08-19): four tables were missing from this
    // backup, and one of them is where the business begins.
    //
    //   client_intake            every new lead enters here. It was NOT backed
    //                            up, so when submissions were stranded on a
    //                            login-less agent there was no restore path and
    //                            no way to size the loss.
    //   broker_referral_requests the highest-intent traffic on the website.
    //   commissions              the income record. Losing it loses the money history.
    //   viewing_responses        since migration 089 this carries the client's
    //                            actual decision after a viewing, including why
    //                            a property was not a fit.
    const [clientsRes, viewingsRes, offersRes, pipelineRes, activityRes,
           intakeRes, referralRes, commissionsRes, responsesRes] = await Promise.all([
      db.from('clients').select('*').order('created_at', { ascending: false }),
      db.from('viewings').select('*').order('created_at', { ascending: false }),
      db.from('offers').select('*').order('created_at', { ascending: false }),
      db.from('pipeline').select('*').order('created_at', { ascending: false }),
      db.from('activity_log').select('*')
        .gte('created_at', new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString())
        .order('created_at', { ascending: false }),
      db.from('client_intake').select('*').order('created_at', { ascending: false }),
      db.from('broker_referral_requests').select('*').order('created_at', { ascending: false }),
      db.from('commissions').select('*').order('created_at', { ascending: false }),
      db.from('viewing_responses').select('*').order('created_at', { ascending: false }),
    ]);

    const backupDate = new Date().toISOString().slice(0, 10);
    const backup = {
      generated_at: new Date().toISOString(),
      generated_by: 'Maxwell DealFlow CRM — Automated Weekly Backup',
      data: {
        clients:      clientsRes.data  || [],
        viewings:     viewingsRes.data || [],
        offers:       offersRes.data   || [],
        pipeline:     pipelineRes.data || [],
        activity_log: activityRes.data || [],
        client_intake:            intakeRes.data      || [],
        broker_referral_requests: referralRes.data    || [],
        commissions:              commissionsRes.data || [],
        viewing_responses:        responsesRes.data   || [],
      },
      summary: {
        total_clients:  (clientsRes.data  || []).length,
        total_viewings: (viewingsRes.data || []).length,
        total_offers:   (offersRes.data   || []).length,
        pipeline_deals: (pipelineRes.data || []).length,
        activity_entries: (activityRes.data || []).length,
        total_intakes:     (intakeRes.data      || []).length,
        broker_referrals:  (referralRes.data    || []).length,
        total_commissions: (commissionsRes.data || []).length,
        viewing_responses: (responsesRes.data   || []).length,
      }
    };

    const backupJson = JSON.stringify(backup, null, 2);
    const backupBase64 = btoa(unescape(encodeURIComponent(backupJson)));
    const filename = `maxwell-dealflow-backup-${backupDate}.json`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        refresh_token: REFRESH_TOKEN,
        grant_type: 'refresh_token',
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) throw new Error('Gmail token failed: ' + JSON.stringify(tokenData));

    const boundary = `b_${crypto.randomUUID().replace(/-/g, '')}`;
    const emailLines = [
      `From: Maxwell DealFlow CRM <${GMAIL_USER}>`,
      `To: ${AGENT_EMAIL}`,
      `Subject: 🔒 Weekly Backup — Maxwell DealFlow CRM — ${backupDate}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      '',
      `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#222;padding:20px;">
        <h2 style="color:#1a6ef5;">📦 Weekly Data Backup</h2>
        <p>Your Maxwell DealFlow CRM data has been automatically backed up.</p>
        <table style="border-collapse:collapse;width:100%;max-width:400px;margin:20px 0;">
          <tr style="background:#f5f5f5;"><td style="padding:8px 12px;font-weight:bold;">Date</td><td style="padding:8px 12px;">${backupDate}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;">Clients</td><td style="padding:8px 12px;">${backup.summary.total_clients}</td></tr>
          <tr style="background:#f5f5f5;"><td style="padding:8px 12px;font-weight:bold;">Viewings</td><td style="padding:8px 12px;">${backup.summary.total_viewings}</td></tr>
          <tr><td style="padding:8px 12px;font-weight:bold;">Offers</td><td style="padding:8px 12px;">${backup.summary.total_offers}</td></tr>
          <tr style="background:#f5f5f5;"><td style="padding:8px 12px;font-weight:bold;">Pipeline Deals</td><td style="padding:8px 12px;">${backup.summary.pipeline_deals}</td></tr>
        </table>
        <p style="font-size:13px;color:#666;">The full backup is attached as <strong>${filename}</strong>.
        Store it somewhere safe (Google Drive, email archive).<br>
        This backup was generated automatically by your DealFlow system.</p>
        <p style="font-size:11px;color:#aaa;margin-top:30px;">Maxwell DealFlow CRM — Automated Backup System</p>
      </body></html>`,
      '',
      `--${boundary}`,
      `Content-Type: application/json; name="${filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      backupBase64,
      '',
      `--${boundary}--`,
    ];

    const rawEmail = emailLines.join('\r\n');
    const encoder = new TextEncoder();
    const rawBytes = encoder.encode(rawEmail);
    let binary = '';
    rawBytes.forEach(b => binary += String.fromCharCode(b));
    const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: encoded }),
    });
    const sendData = await sendRes.json();
    if (!sendRes.ok) throw new Error('Gmail send failed: ' + JSON.stringify(sendData));

    return new Response(JSON.stringify({
      success: true,
      backup_date: backupDate,
      summary: backup.summary,
      message: `Backup emailed to ${AGENT_EMAIL}`,
    }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  } catch (err) {
    console.error('Backup error:', err);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

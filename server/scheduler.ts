import cron from 'node-cron';
import { checkForNewExcelFile, isExcelSyncAvailable } from './excelSync';
import { reloadExcelData } from './excelParser';
import { isJobEnabled } from './integrations';
import { runWithAdvisoryLock, trackCron, trackTimeout } from './jobs';

const EXCEL_SFTP_LOCK = 874203201;

async function runExcelUpdate(label: string): Promise<void> {
  console.log(`[Scheduler] ${label}`);

  try {
    const syncResult = await checkForNewExcelFile();

    if (!syncResult.success) {
      console.log(`[Scheduler] No new Excel file found: ${syncResult.message}`);
      return;
    }

    console.log(`[Scheduler] New Excel file found: ${syncResult.originalFileName}`);

    const reloadResult = await reloadExcelData();

    if (!reloadResult.success) {
      console.error(`[Scheduler] Failed to reload Excel data: ${reloadResult.error}`);
      return;
    }

    console.log(`[Scheduler] ✓ Excel data successfully updated from ${syncResult.originalFileName}`);
    console.log(`[Scheduler] ✓ Current file: ${reloadResult.fileName}`);
  } catch (error: any) {
    console.error('[Scheduler] Error during scheduled Excel update:', error.message);
  }
}

// Server-side scheduled task to check for Excel updates at 7:20 AM EST/EDT daily
export function initializeScheduler() {
  if (!isJobEnabled("ENABLE_EXCEL_SFTP_CRON")) {
    console.log("[cron] excelSftp disabled");
    return;
  }
  if (!isExcelSyncAvailable()) {
    console.warn(
      '[Scheduler] Excel SFTP sync disabled — set SFTP_HOST, SFTP_USER, and SFTP_PASSWORD. SharePoint image uploads are unaffected.',
    );
    return;
  }

  console.log('[Scheduler] Initializing Excel SFTP update scheduler...');

  const cronExpression = '20 7 * * *';

  const task = cron.schedule(cronExpression, async () => {
    const timestamp = new Date().toLocaleString('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });

    await runWithAdvisoryLock("excelSftp", EXCEL_SFTP_LOCK, () =>
      runExcelUpdate(`Running scheduled Excel SFTP update at ${timestamp} EST/EDT`),
    );
  }, {
    timezone: 'America/New_York'
  });
  trackCron(task);

  console.log('[Scheduler] ✓ Excel SFTP scheduler initialized (daily at 7:20 AM EST/EDT)');

  const initial = setTimeout(() => {
    void runWithAdvisoryLock("excelSftp", EXCEL_SFTP_LOCK, () =>
      runExcelUpdate('Running initial Excel SFTP update check on server startup...'),
    );
  }, 10000);
  trackTimeout(initial);
}

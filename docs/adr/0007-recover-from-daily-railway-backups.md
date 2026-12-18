# Recover from daily Railway backups

Export PostgreSQL every 24 hours to a private Railway bucket. The Railway workspace does not support native scheduled volume snapshots on its current plan. A restore returns the ledger to the last successful export, so more recent changes can be lost. Test a restore before onboarding users.

The restore script revokes restored API keys. Check every restored dashboard link before enabling key management. A backup may contain links that an operator removed later.

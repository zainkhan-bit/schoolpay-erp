# When a school leaves

The privacy page promises that a school can export its data, and that the data is deleted on request or 90 days after the subscription ends. These two commands do that. They run on an operator's computer with `DATABASE_URL` of the owner of the tables (not the website's role) and `DB_SCHEMA=schoolpay`.

1. **Suspend the school** on its page under Platform, Schools. Everyone is signed out.
2. **Export it**: `npm run school:export -- <school id> <new folder>`. One CSV file per table that Excel opens, and the uploaded files in `files/`. Passwords, sign-in secrets and payment keys are never exported. Files that no virus scan has cleared are left out, and the command says how many. The folder holds personal data: hand it over privately and delete your copy.
3. **See what a deletion removes**: `npm run school:delete -- <school id>`. This changes nothing.
4. **Delete it**: `npm run school:delete -- <school id> --name "<exact name>"`. It runs as one transaction and is refused unless the school is suspended and the name matches. It can't be undone.
5. **Delete the backup files** the command lists, in every place that holds them. Database backups of the hosting provider run out on their own schedule.

What stays: the school's name, its subscription and its School Pay invoices, for tax and accounting law. Its contact details are cleared. A learner who also studied at another school on the platform stays with that school.

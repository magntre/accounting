export const notInUse = 'the account is not in use: press Use again for it on Settings, Chart of accounts';

export const outOfUse = { code: 'account_stopped', message: notInUse } as const;

export const accountCode = (unfit: string) => (unfit === notInUse ? outOfUse.code : 'account');

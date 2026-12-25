import { SetMetadata, type Type } from '@nestjs/common';
import {
  permissionKey,
  readAccountLines,
  readAccounts,
  readBalanceSheet,
  readBank,
  readProfitAndLoss,
  readTrialBalance,
  type Permission,
} from './permissions.ts';

export type Input = {
  type: 'object';
  properties: Record<string, { type: 'string'; description: string; enum?: string[] }>;
  required: string[];
  additionalProperties: false;
};

export type Offer = { tool: string; description: string; input: Input };

export type OfferedTool = Offer & { permission: Permission; controller: Type<object>; method: string };

export const offeredKey = 'accounting:offered';

export const offerable: readonly Permission[] = [
  readAccounts,
  readTrialBalance,
  readAccountLines,
  readProfitAndLoss,
  readBalanceSheet,
  readBank,
];

export const Offered = (offer: Offer) => SetMetadata(offeredKey, offer);

export function input<const Name extends string = never>(
  properties = {} as Record<Name, Input['properties'][string]>,
  required: NoInfer<Name>[] = [],
): Input {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const aDate = (description: string) => ({ type: 'string' as const, description: `${description}, as YYYY-MM-DD` });
export const aString = (description: string) => ({ type: 'string' as const, description });
export const aChoice = (description: string) => ({ type: 'string' as const, description, enum: ['true', 'false'] });

export function offeredTools(controllers: Type<object>[]): OfferedTool[] {
  const tools = controllers.flatMap((controller) => {
    const prototype = controller.prototype as Record<string, object>;
    return Object.getOwnPropertyNames(prototype)
      .filter((method) => method !== 'constructor')
      .flatMap((method) => {
        const offer = Reflect.getMetadata(offeredKey, prototype[method]) as Offer | undefined;
        if (!offer) return [];
        const permission = Reflect.getMetadata(permissionKey, prototype[method]) as Permission;
        if (!offerable.includes(permission)) {
          throw new Error(`${controller.name}.${method} is offered as ${offer.tool} under ${permission}, which cannot be: see offerable`);
        }
        return [{ ...offer, permission, controller, method }];
      });
  });
  const twice = tools.find(({ tool }, index) => tools.findIndex((other) => other.tool === tool) < index);
  if (twice) throw new Error(`two offered routes have the same tool name, ${twice.tool}`);
  return tools;
}

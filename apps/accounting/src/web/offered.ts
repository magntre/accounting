import { SetMetadata, type Type } from '@nestjs/common';
import {
  permissionKey,
  prepareCodings,
  readAccountLines,
  readAccounts,
  readBalanceSheet,
  readBank,
  readCoding,
  readPostings,
  readProfitAndLoss,
  readTrialBalance,
  readYearEnd,
  type Permission,
} from './permissions.ts';
import type { Results, ToolName } from '../assistants/marks.ts';

type Text = { type: 'string'; description: string; enum?: string[] };
type Texts = { type: 'object'; properties: Record<string, Text>; required: string[]; additionalProperties: false };

export type Property = Text | (Texts & { description: string }) | { type: 'array'; description: string; items: Texts; maxItems: number };

export type Input = {
  type: 'object';
  properties: Record<string, Property>;
  required: string[];
  additionalProperties: false;
};

export type Offer = { tool: ToolName; description: string; input: Input };

export type OfferedTool = Offer & { permission: Permission; controller: Type<object>; method: string };

export const offeredKey = 'accounting:offered';

export const offerable: readonly Permission[] = [
  readAccounts,
  readTrialBalance,
  readAccountLines,
  readProfitAndLoss,
  readBalanceSheet,
  readBank,
  readCoding,
  prepareCodings,
  readPostings,
  readYearEnd,
];

type Route<Name extends ToolName> = (...given: never[]) => Promise<Results[Name]>;

export const Offered = <Name extends ToolName>(offer: Offer & { tool: Name }) =>
  SetMetadata(offeredKey, offer) as <Method extends Route<Name>>(target: object, key: string, descriptor: TypedPropertyDescriptor<Method>) => void;

export function input<const Name extends string = never>(
  properties = {} as Record<Name, Input['properties'][string]>,
  required: NoInfer<Name>[] = [],
): Input {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const someTexts = (description: string, fields: Record<string, string>, required: string[] = []): Texts & { description: string } => ({
  type: 'object',
  description,
  properties: Object.fromEntries(Object.entries(fields).map(([name, about]) => [name, { type: 'string', description: about }])),
  required,
  additionalProperties: false,
});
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

import {
  Catch,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  type ArgumentsHost,
  type CanActivate,
  type DynamicModule,
  type ExceptionFilter,
  type ExecutionContext,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { Assistants } from '../assistants/endpoints.ts';
import type { Send } from '../books/submit-opening.ts';
import { Database } from '../database/database.ts';
import type { RateSettings } from '../fx/settings.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { authenticatorState } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import { allowedAssistants, AssistantsController } from './assistants.controller.ts';
import { AuthenticatorController, authenticatorKeys } from './authenticator.controller.ts';
import { BankAccountsController } from './bank-accounts.controller.ts';
import { BankController } from './bank.controller.ts';
import { BankImportsController } from './bank-imports.controller.ts';
import { ClosesController } from './closes.controller.ts';
import { BooksController, sendPending, servedTenant } from './books.controller.ts';
import { OpeningCorrectionController } from './opening-correction.controller.ts';
import { GatewaysController } from './gateways.controller.ts';
import { OpeningItemsController } from './opening-items.controller.ts';
import { CodingController } from './coding.controller.ts';
import { AssetsController } from './assets.controller.ts';
import { CompareController } from './compare.controller.ts';
import { DocumentsController } from './documents.controller.ts';
import { ContactsController } from './contacts.controller.ts';
import { DraftsController } from './drafts.controller.ts';
import { InvoiceDraftsController } from './invoice-drafts.controller.ts';
import { RepeatsController } from './repeats.controller.ts';
import { fileQuota, FilesController } from './files.controller.ts';
import { ApiError } from './errors.ts';
import { HeldController } from './held.controller.ts';
import { JournalsController } from './journals.controller.ts';
import { admit } from '../../../../libs/signin/src/web/guard.ts';
import type { BodyReader } from '../../../../libs/signin/src/web/bodies.ts';
import { RateLimit, shared, type Gate } from '../../../../libs/signin/src/web/limits.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { ledgerReads, ReportsController } from './reports.controller.ts';
import { Needs } from './needs.ts';
import { offeredTools } from './offered.ts';
import { PayRunsController } from './pay-runs.controller.ts';
import { MenuController } from './menu.controller.ts';
import { SummaryController } from './summary.controller.ts';
import { takesEntriesKey, takesFileKey, takesNoFile, Uploads } from './uploads.ts';
import { allowed, needsUnlock, permissionKey, publicRoute, type Permission } from './permissions.ts';
import { RatesController, ratesConfigured } from './rates.controller.ts';
import { sendError, type Response } from './response.ts';
import { SessionController, type SignedInRequest } from './session.controller.ts';
import { SignInController } from './signin.controller.ts';
import { TaxController } from './tax.controller.ts';

@Controller('healthz')
class HealthController {
  #probe: () => Promise<unknown>;

  constructor(@Inject(Database) database: Database) {
    this.#probe = shared(() => database.read((client) => client.query('SELECT 1')), 20_000);
  }

  @Get()
  @Needs(publicRoute)
  async health(): Promise<{ status: string }> {
    try {
      await this.#probe();
    } catch (cause) {
      throw new ApiError('unavailable', { cause });
    }
    return { status: 'ok' };
  }
}

const perSession = Symbol('api limit');
const intake = Symbol('intake');

export type Intake = { lookups: Gate; bodies: BodyReader; fileQuota: number; entriesBytes: number };

@Injectable()
class PermissionGuard implements CanActivate {
  #signIn: SignIn;
  #limit: RateLimit;
  #intake: Intake;
  #database: Database;
  #uploads: Uploads;

  constructor(
    @Inject(SignIn) signIn: SignIn,
    @Inject(perSession) limit: RateLimit,
    @Inject(intake) taken: Intake,
    @Inject(Database) database: Database,
  ) {
    this.#database = database;
    this.#signIn = signIn;
    this.#limit = limit;
    this.#intake = taken;
    this.#uploads = new Uploads(database, taken.fileQuota, taken.entriesBytes);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permission: unknown = Reflect.getMetadata(permissionKey, context.getHandler());
    const request = context.switchToHttp().getRequest<SignedInRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    if (permission === publicRoute) {
      await this.#intake.bodies(request);
      return true;
    }
    const admission = await admit(
      this.#signIn,
      this.#limit,
      this.#intake.lookups,
      request.headers.cookie,
      permission ? (role) => allowed(role, permission) : undefined,
    );
    if ('refused' in admission) {
      if (admission.refused === 'too_many_requests') response.setHeader('Retry-After', admission.wait);
      throw new ApiError(admission.refused);
    }
    const { session } = admission;
    response.locals.who = { tenant: session.tenant, user: session.user };
    request.session = session;
    if (needsUnlock.includes(permission as Permission)) {
      const { unlockedUntil } = await authenticatorState(this.#database, session, new Date());
      if (!unlockedUntil) throw new ApiError('locked');
    }
    if (Reflect.getMetadata(takesFileKey, context.getHandler())) await this.#uploads.receive(request, response, session.tenant);
    else if (Reflect.getMetadata(takesEntriesKey, context.getHandler())) await this.#uploads.receiveEntries(request, response, session.tenant);
    else {
      takesNoFile(request);
      await this.#intake.bodies(request);
    }
    return true;
  }
}

@Catch()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    sendError(host.switchToHttp().getResponse<Response>(), error);
  }
}

export const controllers = [
  HealthController,
  SignInController,
  SessionController,
  AuthenticatorController,
  AssistantsController,
  BooksController,
  OpeningItemsController,
  OpeningCorrectionController,
  ClosesController,
  BankController,
  BankAccountsController,
  BankImportsController,
  CodingController,
  CompareController,
  AssetsController,
  HeldController,
  JournalsController,
  DocumentsController,
  DraftsController,
  InvoiceDraftsController,
  RepeatsController,
  ContactsController,
  FilesController,
  RatesController,
  GatewaysController,
  ReportsController,
  TaxController,
  PayRunsController,
  MenuController,
  SummaryController,
];

@Module({})
export class WebModule {
  static register(
    database: Database,
    signIn: SignIn,
    limit: RateLimit,
    taken: Intake,
    send: Send | null,
    reads: Reads | null,
    rates: RateSettings,
    served: string | null,
    keys: Keys | null,
    assistants: Assistants | null,
  ): DynamicModule {
    offeredTools(controllers);
    return {
      module: WebModule,
      controllers,
      providers: [
        { provide: Database, useValue: database },
        { provide: SignIn, useValue: signIn },
        { provide: perSession, useValue: limit },
        { provide: intake, useValue: taken },
        { provide: fileQuota, useValue: taken.fileQuota },
        { provide: sendPending, useValue: send },
        { provide: ledgerReads, useValue: reads },
        { provide: ratesConfigured, useValue: rates },
        { provide: servedTenant, useValue: served },
        { provide: authenticatorKeys, useValue: keys },
        { provide: allowedAssistants, useValue: assistants },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_FILTER, useClass: Errors },
      ],
    };
  }
}

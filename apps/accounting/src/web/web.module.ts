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
import { Database } from '../database/database.ts';
import { SignIn } from '../signin/flow.ts';
import { ApiError } from './errors.ts';
import { shared } from './limits.ts';
import { Needs } from './needs.ts';
import { allowed, permissionKey, publicRoute } from './permissions.ts';
import { sendError, type Response } from './response.ts';
import { SignInController } from './signin.controller.ts';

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

@Injectable()
class PermissionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (allowed(Reflect.getMetadata(permissionKey, context.getHandler()))) return true;
    throw new ApiError('unauthorized');
  }
}

@Catch()
class Errors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    sendError(host.switchToHttp().getResponse<Response>(), error);
  }
}

@Module({})
export class WebModule {
  static register(database: Database, signIn: SignIn): DynamicModule {
    return {
      module: WebModule,
      controllers: [HealthController, SignInController],
      providers: [
        { provide: Database, useValue: database },
        { provide: SignIn, useValue: signIn },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_FILTER, useClass: Errors },
      ],
    };
  }
}

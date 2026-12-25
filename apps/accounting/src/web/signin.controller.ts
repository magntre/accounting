import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { routes, type Providers, type SignInStart } from '../../../../libs/api/src/routes.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import { Needs } from './needs.ts';
import { publicRoute } from './permissions.ts';
import { noteFailure, type Response } from './response.ts';

@Controller()
export class SignInController {
  #signIn: SignIn;

  constructor(@Inject(SignIn) signIn: SignIn) {
    this.#signIn = signIn;
  }

  @Get(routes.providers)
  @Needs(publicRoute)
  providers(): Providers {
    return { providers: this.#signIn.providers() };
  }

  @Post(routes.signIn)
  @HttpCode(200)
  @Needs(publicRoute)
  async begin(@Body() body: unknown, @Res({ passthrough: true }) response: Response): Promise<SignInStart> {
    const { redirect, cookie } = await this.#signIn.begin(body);
    response.setHeader('Set-Cookie', cookie);
    return { redirect };
  }

  @Get('auth/callback')
  @Needs(publicRoute)
  async callback(@Req() request: IncomingMessage, @Res() response: Response): Promise<void> {
    const { location, cookies, failure } = await this.#signIn.finish(request.url ?? '/', request.headers.cookie);
    if (failure) noteFailure(response, failure.code, failure.error);
    response.writeHead(303, { Location: location, 'Set-Cookie': cookies }).end();
  }
}

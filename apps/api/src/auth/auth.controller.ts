import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import {
  IsEmail,
  IsDefined,
  IsIn,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { principal, type PrincipalRequest } from '../common/principal';

class PublicKeyDto {
  @Matches(/^(02|03)[0-9a-f]{64}$/i) publicKey!: string;
}
class StartDto extends PublicKeyDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsIn(['login', 'recovery']) purpose!: 'login' | 'recovery';
}
class VerifyDto {
  @IsUUID() challengeId!: string;
  @IsString() @MinLength(20) @MaxLength(32768) encryptedOtpBundle!: string;
}
class SignatureDto extends PublicKeyDto {
  @IsIn(['CLIENT_SIGNATURE_SCHEME_API_P256'])
  scheme!: 'CLIENT_SIGNATURE_SCHEME_API_P256';
  @IsString() @MinLength(1) @MaxLength(12000) message!: string;
  @Matches(/^[a-f0-9]{128,160}$/i) signature!: string;
}
class FinishDto {
  @IsUUID() challengeId!: string;
  @IsString() @MinLength(20) @MaxLength(8192) verificationToken!: string;
  @IsDefined()
  @ValidateNested()
  @Type(() => SignatureDto)
  loginSignature!: SignatureDto;
  @IsDefined()
  @ValidateNested()
  @Type(() => SignatureDto)
  signupSignature!: SignatureDto;
}
class ExchangeDto {
  @IsString() @MinLength(20) @MaxLength(8192) providerSession!: string;
  @IsUUID() challengeId!: string;
  @Matches(/^[a-f0-9]{128,160}$/i) signature!: string;
}
class ProfileDto {
  @IsString() @MinLength(2) @MaxLength(80) displayName!: string;
}
class PasskeyDto {
  @Matches(/^[a-zA-Z0-9_-]{8,2048}$/) credentialId!: string;
}
function token(request: PrincipalRequest) {
  principal(request);
  return request.header('authorization')!.slice(7);
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Get('config') config() {
    return this.auth.config();
  }
  @Post('otp/start')
  @HttpCode(200)
  start(@Body() body: StartDto, @Req() request: Request) {
    return this.auth.start(
      body.email,
      body.publicKey,
      body.purpose,
      request.ip ?? 'unknown',
    );
  }
  @Post('otp/verify')
  @HttpCode(200)
  verify(@Body() body: VerifyDto) {
    return this.auth.verifyCode(body.challengeId, body.encryptedOtpBundle);
  }
  @Post('otp/finish')
  @HttpCode(200)
  finish(@Body() body: FinishDto) {
    return this.auth.finish(
      body.challengeId,
      body.verificationToken,
      body.loginSignature,
      body.signupSignature,
    );
  }
  @Post('challenge')
  @HttpCode(200)
  challenge(@Body() body: PublicKeyDto, @Req() request: Request) {
    return this.auth.challenge(body.publicKey, request.ip ?? 'unknown');
  }
  @Post('session')
  @HttpCode(200)
  session(@Body() body: ExchangeDto) {
    return this.auth.exchange(
      body.providerSession,
      body.challengeId,
      body.signature,
    );
  }
  @Post('passkey/resolve')
  @HttpCode(200)
  resolvePasskey(@Body() body: PasskeyDto, @Req() request: Request) {
    return this.auth.resolvePasskey(body.credentialId, request.ip ?? 'unknown');
  }
  @Get('me') me(@Req() request: PrincipalRequest) {
    return this.auth.me(token(request));
  }
  @Post('profile')
  @HttpCode(200)
  profile(@Req() request: PrincipalRequest, @Body() body: ProfileDto) {
    return this.auth.profile(token(request), body.displayName);
  }
  @Post('wallet/refresh')
  @HttpCode(200)
  async wallet(@Req() request: PrincipalRequest) {
    const actor = principal(request);
    return this.auth.reconcileWallet(actor.userId);
  }
  @Post('logout')
  @HttpCode(200)
  logout(@Req() request: PrincipalRequest) {
    return this.auth.logout(token(request));
  }
  @Post('logout-all')
  @HttpCode(200)
  logoutAll(@Req() request: PrincipalRequest) {
    return this.auth.logout(token(request), true);
  }
}

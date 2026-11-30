import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { ApplicantAuthGuard } from '../onboarding/applicant-auth.guard';
import {
  ActivateLegalDocumentDto,
  ActiveDocumentQueryDto,
  AdminDocumentsQueryDto,
  AdminSignaturesQueryDto,
  ApplicantConsentDto,
  CreateLegalDocumentDto,
  LegalFileQueryDto,
  PendingQueryDto,
  SignLegalDocumentDto,
  W9SignDto,
} from './dto/legal.dto';
import { clientIp, clientUserAgent } from './legal-logic.util';
import { verifyLegalFileSignature } from './legal-storage.util';
import { assertAdmin, LegalService, RequestMeta } from './legal.service';
import { LegalPublicRateLimitGuard } from './simple-rate-limit.guard';

const meta = (req: any): RequestMeta => ({
  ip: clientIp(req),
  userAgent: clientUserAgent(req),
});

/** Feature flag compartido con el core: solo se apaga con ONBOARDING_ENABLED=false explícito. */
const assertOnboardingEnabled = () => {
  if (String(process.env.ONBOARDING_ENABLED ?? '').toLowerCase() === 'false')
    throw new NotFoundException();
};

/**
 * Id de la solicitud del aspirante. Acepta el guard mínimo de esta rama
 * (`{ applicationId }`) y el del core (la entidad de la solicitud, con `id`).
 */
const applicantId = (req: any): string => {
  const a = req?.applicant;
  const id = a?.applicationId ?? a?.id;
  if (!id) throw new ForbiddenException();
  return String(id);
};

/** Envía un PDF como descarga, sin caché ni sniffing. */
export const sendPdfAttachment = (
  res: Response,
  buffer: Buffer,
  filename: string,
) => {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Length': String(buffer.length),
    'Content-Disposition': `attachment; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  });
  res.end(buffer);
};

// ---------------------------------------------------------------- Aspirante (onboarding)

@ApiTags('onboarding-legal')
@Controller('onboarding')
export class OnboardingLegalController {
  constructor(private readonly legalService: LegalService) {}

  /** Público: documento activo para mostrar ANTES de pedir datos personales. */
  @Get('legal/:code/active')
  @UseGuards(LegalPublicRateLimitGuard)
  getActive(
    @Param('code') code: string,
    @Query() query: ActiveDocumentQueryDto,
  ) {
    assertOnboardingEnabled();
    return this.legalService.getActiveDocumentView(
      String(code).toUpperCase(),
      query.lang,
    );
  }

  @ApiBearerAuth()
  @SkipApproval()
  @Post('me/consent')
  @UseGuards(ApplicantAuthGuard)
  signConsent(@Body() dto: ApplicantConsentDto, @Request() req: any) {
    assertOnboardingEnabled();
    return this.legalService.signConsentForApplicant(
      applicantId(req),
      dto.legalDocumentId,
      dto,
      meta(req),
    );
  }

  @ApiBearerAuth()
  @SkipApproval()
  @Post('me/w9/sign')
  @UseGuards(ApplicantAuthGuard)
  signW9(@Body() dto: W9SignDto, @Request() req: any) {
    assertOnboardingEnabled();
    return this.legalService.signW9ForApplicant(
      applicantId(req),
      dto.signature,
      meta(req),
    );
  }

  @ApiBearerAuth()
  @Get('me/documents')
  @UseGuards(ApplicantAuthGuard)
  documents(@Request() req: any) {
    assertOnboardingEnabled();
    return this.legalService.listForApplication(applicantId(req));
  }
}

// ---------------------------------------------------------------- Usuario (app/web)

@ApiBearerAuth()
@ApiTags('me-legal')
@Controller('me/legal')
export class MeLegalController {
  constructor(private readonly legalService: LegalService) {}

  /** Firmar su propio documento no es un cambio de negocio: sin aprobación (también para rol 9). */
  @SkipApproval()
  @Post(':documentId/sign')
  @UseGuards(AuthGuard('jwt'))
  sign(
    @Param('documentId') documentId: string,
    @Body() dto: SignLegalDocumentDto,
    @Request() req: any,
  ) {
    if (
      dto.legalDocumentId &&
      String(dto.legalDocumentId) !== String(documentId)
    ) {
      throw new ForbiddenException('Document id mismatch.');
    }
    return this.legalService.signForUser(
      req.user.user,
      documentId,
      dto,
      meta(req),
    );
  }

  @Get('signatures')
  @UseGuards(AuthGuard('jwt'))
  signatures(@Request() req: any) {
    return this.legalService.listForUser(String(req.user.user.id));
  }

  /** Lo mismo que `pendingLegal` de GET /me/onboarding (útil por separado). */
  @Get('pending')
  @UseGuards(AuthGuard('jwt'))
  pending(@Query() query: PendingQueryDto, @Request() req: any) {
    return this.legalService.getPendingForUser(
      String(req.user.user.id),
      query.lang,
    );
  }
}

// ---------------------------------------------------------------- Admin

@ApiBearerAuth()
@ApiTags('admin-legal')
@Controller('admin/legal')
export class AdminLegalController {
  constructor(private readonly legalService: LegalService) {}

  @Get('documents')
  @UseGuards(AuthGuard('jwt'))
  listDocuments(@Query() query: AdminDocumentsQueryDto, @Request() req: any) {
    assertAdmin(req.user.user);
    return this.legalService.listDocuments(query);
  }

  /** Nueva versión (queda inactiva hasta activarla). Rol 9 pasa por aprobación. */
  @Post('documents')
  @UseGuards(AuthGuard('jwt'))
  createDocument(@Body() dto: CreateLegalDocumentDto, @Request() req: any) {
    return this.legalService.createDocument(dto, req.user.user);
  }

  @Post('documents/:id/activate')
  @UseGuards(AuthGuard('jwt'))
  activate(
    @Param('id') id: string,
    @Body() dto: ActivateLegalDocumentDto,
    @Request() req: any,
  ) {
    return this.legalService.activateDocument(id, dto ?? {}, req.user.user);
  }

  @Get('signatures')
  @UseGuards(AuthGuard('jwt'))
  signatures(@Query() query: AdminSignaturesQueryDto, @Request() req: any) {
    return this.legalService.listSignaturesAdmin(query, req.user.user);
  }

  @Get('signatures/:id/download')
  @UseGuards(AuthGuard('jwt'))
  async download(
    @Param('id') id: string,
    @Request() req: any,
    @Res() res: Response,
  ) {
    assertAdmin(req.user.user);
    const { buffer, filename } = await this.legalService.getSignaturePdf(id);
    sendPdfAttachment(res, buffer, filename);
  }
}

// ---------------------------------------------------------------- Descarga por URL firmada

@ApiTags('legal-files')
@Controller('legal/files')
export class LegalFilesController {
  constructor(private readonly legalService: LegalService) {}

  /** URL de corta duración (5 min, HMAC) devuelta como `pdfUrl`. Sin JWT: la firma es la credencial. */
  @Get(':signatureId')
  @UseGuards(LegalPublicRateLimitGuard)
  async download(
    @Param('signatureId') signatureId: string,
    @Query() query: LegalFileQueryDto,
    @Res() res: Response,
  ) {
    if (!verifyLegalFileSignature(String(signatureId), query.exp, query.sig)) {
      throw new ForbiddenException('Link expired or invalid.');
    }
    const { buffer, filename } =
      await this.legalService.getSignaturePdf(signatureId);
    sendPdfAttachment(res, buffer, filename);
  }
}

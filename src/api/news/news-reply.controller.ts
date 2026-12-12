import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { NewsRepliesService } from './news-replies.service';

export class NewsReplyDto {
  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  message: string;
}

/** Público: el token firmado del SMS identifica la noticia y a la persona. */
@ApiTags('news')
@SkipApproval()
@Controller('news-reply')
export class NewsReplyController {
  constructor(private readonly replies: NewsRepliesService) { }

  @Get(':token')
  view(@Param('token') token: string) {
    return this.replies.view(token);
  }

  @Post(':token')
  @HttpCode(200)
  reply(@Param('token') token: string, @Body() dto: NewsReplyDto) {
    return this.replies.replyFromLink(token, dto.message);
  }
}

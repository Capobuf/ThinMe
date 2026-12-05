import {
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  MaxLength,
} from 'class-validator';

const MANAGER_URL = {
  protocols: ['http', 'https'],
  require_protocol: true,
  require_tld: false,
};

export class GeneralSettingsDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  companyName?: string;

  /** Address agents and browsers use to reach this server; plain http://IP:port is allowed. */
  @IsOptional()
  @IsUrl(MANAGER_URL)
  @MaxLength(200)
  managerUrl?: string;
}

export class SetupDto {
  /** One-time token printed by the host command `setup-token`. */
  @IsString()
  @Length(1, 100)
  token: string;

  @IsString()
  @Length(1, 100)
  companyName: string;

  @IsUrl(MANAGER_URL)
  @MaxLength(200)
  managerUrl: string;

  @IsString()
  @Length(1, 100)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Length(8, 128)
  password: string;
}

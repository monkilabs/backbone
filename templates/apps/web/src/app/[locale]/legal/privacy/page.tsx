import { readLegalText } from '../../../../lib/legal';
import { LegalPage, legalMetadata, type LegalPageProps } from '../LegalPage';

export const generateMetadata = legalMetadata('privacy');

export default async function PrivacyPage({ params }: LegalPageProps) {
  return <LegalPage text={await readLegalText('privacy', (await params).locale)} />;
}

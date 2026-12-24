import { readLegalText } from '../../../../lib/legal';
import { LegalPage, legalMetadata, type LegalPageProps } from '../LegalPage';

export const generateMetadata = legalMetadata('terms');

export default async function TermsPage({ params }: LegalPageProps) {
  return <LegalPage text={await readLegalText('terms', (await params).locale)} />;
}

import { Button, Heading, Section, Text } from 'react-email';
import EmailLayout from './EmailLayout.tsx';

interface MagicLinkProps {
  firstName: string;
  url: string;
  siteTitle: string;
  siteUrl: string;
}

function MagicLink ({ firstName, url, siteTitle, siteUrl }: MagicLinkProps) {
  return (
    <EmailLayout preview={MagicLink.getSubject({ siteTitle })} siteTitle={siteTitle} siteUrl={siteUrl}>
      <Section className='mb-3'>
        <Heading as='h1' className='font-28 text-fg m-0 font-sans'>
          {`Sign in to ${siteTitle}`}
        </Heading>
      </Section>
      <Text className='font-16 text-fg-2 mx-auto mt-0 mb-4 max-w-[380px] text-center font-sans'>
        {`Hello ${firstName},`}
      </Text>
      <Text className='font-16 text-fg-2 mx-auto mt-0 mb-8 max-w-[380px] text-center font-sans'>
        Open this link on the device where you have the app installed to sign in.
      </Text>
      <Section className='mb-6 text-center'>
        <Button
          href={url}
          className='bg-brand font-16 text-fg-inverted inline-block rounded-lg px-7 py-4 text-center font-sans leading-6'
        >
          <span data-skip-in-text='true'>Sign in</span>
        </Button>
      </Section>
      <Text className='font-13 text-fg-3 mx-auto mt-8 mb-0 max-w-[400px] text-center font-sans'>
        This link expires in five minutes and can only be used once. If you did not request it, ignore this email.
      </Text>
    </EmailLayout>
  );
}

MagicLink.PreviewProps = {
  firstName: 'Maya',
  url: 'https://preview.site/auth/magic-link?token=preview-token',
  siteTitle: 'Pocket Gardens',
  siteUrl: 'https://preview.site',
};

MagicLink.getSubject = ({ siteTitle }: { siteTitle?: string }) => {
  return `Your ${siteTitle || 'Pocket Gardens'} sign-in link`;
};

export default MagicLink;

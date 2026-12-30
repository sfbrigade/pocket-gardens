import { ReactNode } from 'react';
import { Body, Column, Container, Head, Html, Link, Preview, Row, Section, Tailwind, Text } from 'react-email';
import plugin from 'tailwindcss/plugin';

const colors = {
  bg: '#FFFFFF',
  'bg-2': '#F3F4F6',
  fg: '#14171E',
  'fg-2': '#43454B',
  'fg-3': '#7B7D81',
  'fg-inverted': '#FFFFFF',
  stroke: '#F0F0F0',
  'stroke-strong': '#E4E4E7',
  brand: '#2E6B4B',
};

const fontScale = {
  11: {
    fontSize: '11px',
    fontWeight: '420',
    letterSpacing: '-0.033px',
    lineHeight: '1.5',
  },
  13: {
    fontSize: '13px',
    fontWeight: '420',
    letterSpacing: '-0.039px',
    lineHeight: '1.5',
  },
  14: { fontSize: '14px', fontWeight: '450', lineHeight: '1.5' },
  16: {
    fontSize: '16px',
    fontWeight: '420',
    letterSpacing: '-0.048px',
    lineHeight: '1.5',
  },
  24: {
    fontSize: '24px',
    fontWeight: '600',
    letterSpacing: '-0.084px',
    lineHeight: '1',
  },
  28: {
    fontSize: '28px',
    fontWeight: '600',
    letterSpacing: '-0.084px',
    lineHeight: '1.3',
  },
  32: {
    fontSize: '32px',
    fontWeight: '600',
    letterSpacing: '-0.64px',
    lineHeight: '1.25',
  },
  40: {
    fontSize: '40px',
    fontWeight: '600',
    letterSpacing: '-0.8px',
    lineHeight: '1.1',
  },
} as const;

export interface EmailLayoutProps {
  preview: string;
  siteTitle: string;
  siteUrl: string;
  children: ReactNode;
}

export function EmailLayout ({ preview, siteTitle, siteUrl, children }: EmailLayoutProps) {
  return (
    <Tailwind
      config={
        {
          plugins: [
            plugin(({ addUtilities, addVariant }) => {
              addVariant('mobile', '@media (max-width: 600px)');
              const utilities: Record<string, Record<string, string>> = {};
              for (const [step, token] of Object.entries(fontScale)) {
                utilities[`.font-${step}`] = token;
              }
              addUtilities(utilities);
            }),
          ],
          theme: {
            extend: {
              colors,
              fontFamily: {
                sans: ['system-ui', 'Arial', 'sans-serif'],
              },
            },
          }
        }
      }
    >
      <Html>
        <Head />
        <Body className='bg-bg-2 m-0 text-center font-sans'>
          <Preview>{preview}</Preview>
          <Container className='mobile:mt-0 mx-auto mt-8 w-full max-w-[640px]'>
            <Section>
              <Section className='bg-bg mobile:px-2 px-6 py-4'>
                <Section className='mb-3 px-6'>
                  <Row>
                    <Column>
                      <Text className='font-13 m-0 font-sans'>
                        <span className='text-fg-3'>{siteTitle}</span>
                      </Text>
                    </Column>
                  </Row>
                </Section>
                <Section className='bg-bg-2 mobile:px-6 mobile:py-12 rounded-[8px] px-[40px] py-[64px] text-center'>
                  {children}
                </Section>
              </Section>
            </Section>
            <Section className='bg-bg'>
              <Row>
                <Column className='px-6 py-10 text-center'>
                  <Text className='font-13 text-fg-3 mx-auto mt-0 mb-8 max-w-[280px] text-center font-sans'>
                    {`Copyright © ${new Date().getFullYear()} ${siteTitle}`}<br />
                    <Link href={siteUrl}>{siteUrl}</Link>
                  </Text>
                </Column>
              </Row>
            </Section>
          </Container>
        </Body>
      </Html>
    </Tailwind>
  );
}

EmailLayout.PreviewProps = {
  preview: 'This is hidden preview text',
  siteTitle: 'Pocket Gardens',
  siteUrl: 'https://preview.site',
};

export default EmailLayout;

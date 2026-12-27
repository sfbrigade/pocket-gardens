import { Container, Text, Title } from '@mantine/core';
import { useHead } from '@unhead/react';
import { useSearchParams } from 'react-router';

import { parsePageParam } from 'src/Admin/admin-pagination';
import PendingCareOffers from './PendingCareOffers';

export default function AdminCareOffersList () {
  useHead({ title: 'Care Offers' });
  const [params] = useSearchParams();
  return (
    <Container pb='xl'>
      <Title mb={4}>Care Offers</Title>
      <Text size='sm' c='dimmed' mb='md'>
        Review pending offers from community members who want to help care for a garden.
      </Text>
      <PendingCareOffers page={parsePageParam(params)} />
    </Container>
  );
}

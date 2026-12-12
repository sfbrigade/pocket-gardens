import { Radio, Stack } from '@mantine/core';

function InviteAccessField (props) {
  return (
    <Radio.Group
      name='intendedRole'
      label='Intended platform access'
      description='Staff/Admin access starts once the recipient verifies their email and their account is linked.'
      {...props}
    >
      <Stack gap='xs' mt='xs'>
        <Radio value='user' label='Community Member' />
        <Radio value='admin' label='Staff/Admin' />
      </Stack>
    </Radio.Group>
  );
}

export default InviteAccessField;

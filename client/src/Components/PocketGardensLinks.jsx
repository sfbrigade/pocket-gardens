import { Anchor } from '@mantine/core';

export default function PocketGardensLinks ({ size, onClick }) {
  return (
    <>
      <Anchor size={size} onClick={onClick} href='https://refuserefusesf.org/pocket-gardens'>About Pocket Gardens</Anchor>
      <Anchor size={size} onClick={onClick} href='https://refuserefusesf.org/volunteer'>Volunteer</Anchor>
    </>
  );
}

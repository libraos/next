# LibraOS Teams

A LibraOS Team has its own seats, members, keys and bill. One email can own a Team, manage several Teams it opened, hold a seat in one, and view any number of others. LibraOS Next shows them all from the account button at the bottom left.

## Roles

- **Owner**: manages the Team and pays for it. An owner can give their seat to the team (**Owner (billing only)**): they keep managing it but no longer use LibraOS models there.
- **Member**: takes a seat and uses LibraOS models. Sees no money amounts in the desktop and web app, except a cap or limit they type themselves and the terms of something they approve, such as an automation's spending cap.
- **Viewer**: sees use and billing, changes nothing, takes no seat and uses no LibraOS models. Settings → Account names the Team you view and shows no limit or usage resets of your own.

Every role can sign in to LibraOS Next. Without a seat, LibraOS models show as unavailable in the model picker; your own Claude or ChatGPT subscription still works.

## Switching

Open the account button and click a Team: LibraOS Next connects that Team's key in place of the current one, and a message says which Team is now in use. The command palette has **Switch team** too. With six or more Teams the list has a search box.

Switching replaces the key this computer uses: chats and local LibraOS Engine tasks continue on the Team you switched to. Cloud Workers tasks keep the Team they started in.

## Settings → Teams

- **All teams** lists every Team with your role, seats, members, what was charged to credits this month, the week's use and anything that needs attention (a failed payment, a used-up limit). It opens first when you have two or more Teams, and is there whenever you own or view a Team; a Member of a single Team doesn't have it, and a Member never sees a Team's money. Click a row to open that Team.
- **The Team view** shows its seats, each person's Cloud Workers spend this month, their use of the team allowance and their limit, and pending invites. Owners change a limit in place, remove people and invite new ones; the invite dialog shows what it adds to the bill before you send it. Viewers see the same page without any controls.
- **Your own account not on Team** (another plan, and nobody else in it) has nothing to manage. Settings → Teams offers **Upgrade to Team** in LibraOS Console, which makes this account the team with a seat for you.
- **New team** opens a separate team that you manage and pay for, without a seat in it. It asks for a name, shows the price, and opens the checkout in your browser. Once it is paid, LibraOS Next switches to the new Team and opens Invite.

## Generating invite links

An owner can turn on **Generate invite links** under the seats in Settings → Teams (or on the Team page in LibraOS Console). Invites then give you a link to share instead of an email: after you invite people, you get a link for each address, with **Copy** and **Copy all** (one line per person: the address, a tab, the link). A link works once, for 7 days.

- Each link is shown once, and anyone who has it can join as that person. Share it only with them.
- Lost a link? Invite the address again: you get a new link and the old one stops working. Pending invites sent as links are marked **Link**.
- Someone whose address is new to LibraOS joins straight from the link. If the address already has a LibraOS account or is in another team, LibraOS still emails them a confirmation before they join.
- Turning the setting on or off doesn't change invites already sent. Members and Viewers don't see it.

## Who can open a team

Only Team and Enterprise plan users can open a new team: you need to be using your own account, and it must be on Team or Enterprise with its payments up to date. For anyone else, New team doesn't appear in the account menu or in Settings → Teams. Switch to your own account, or upgrade it to Team, first. Teams you already manage keep working whatever your own plan is.

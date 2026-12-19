import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListRow } from "../../../components/ui/ListRow";
import { consoleAccountStateAtom } from "./consoleAccount";

/** The other way to add computers: sign in once and all of the account's computers appear. */
export function AccountSignInRow() {
  const gt = useGT();
  const navigation = useNavigation();
  const account = useAtomValue(consoleAccountStateAtom);
  const signedIn = account._tag === "SignedIn";
  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        <T>Or use your LibraOS account</T>
      </Text>
      <ListRow
        label={signedIn ? account.email : gt`Sign in to LibraOS`}
        description={
          signedIn
            ? gt`Your computers with remote access on appear in the app. See the ones that are missing.`
            : gt`All your computers with remote access on appear here. No code to scan.`
        }
        onPress={() => navigation.navigate("SettingsAccount")}
      />
    </View>
  );
}

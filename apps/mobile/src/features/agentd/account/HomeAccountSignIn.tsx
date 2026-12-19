import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { consoleAccountStateAtom } from "./consoleAccount";

/** On the empty home screen: sign in to list the account's computers without scanning. */
export function HomeAccountSignIn() {
  const gt = useGT();
  const navigation = useNavigation();
  const account = useAtomValue(consoleAccountStateAtom);
  return (
    <View className="mt-3 items-center">
      <Button
        label={
          account._tag === "SignedIn" ? gt`See your LibraOS computers` : gt`Sign in to LibraOS`
        }
        tone="text"
        onPress={() => navigation.navigate("SettingsAccount")}
      />
    </View>
  );
}

import { BranchOffers } from "./BranchOffers";
import { locationLabels } from "../domain/locationLabels";
import { FocusField, usePageKeyboard } from "./PageInput";
import type { ActivityReport } from "./TodayActivity";
import { CombinedSales } from "./CombinedSales";
import { branchHint, restoredBranch } from "../domain/branchHint";
import { SalesHistory } from "./SalesHistory";
import { canReadReceipts } from "../domain/receipts";
import { reportRange } from "../domain/reportPeriod";
import { BranchReports } from "./BranchReports";
import { OfferPreview } from "./OwnerReportCards";
import { shortRef } from "../domain/owner";
import { OwnerPanel, ReviewScroll } from "./OwnerPanel";
import { ownerPilot } from "../services/owner";
import { insightText } from "../i18n/insights";
import { useShopWording } from "./useShopWording";
import { canReadInbox } from "../services/notifications";
import { useLocale } from "../i18n/useLocale";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  UIManager,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import {
  NavigationContainer,
  DarkTheme,
  DefaultTheme,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  useRoute,
  type RouteProp,
  useNavigationContainerRef,
  usePreventRemove,
  useScrollToTop,
  type NavigationAction,
  type NavigatorScreenParams,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { type Credential } from "../services/sessionVault";
import { type BusinessContext } from "../domain/contracts";
import { supportsRememberedSession } from "../platform/vault";
import { supportsPush } from "../platform/push";
import { t, isRTL } from "../i18n";
import { Card, Button } from "./ui";
import { ConsolidatedSales } from "./ConsolidatedSales";
import { LiveOverview, type RefreshBinding } from "./LiveOverview";
import { BusinessInsights } from "./BusinessInsights";
import { BusinessStock } from "./BusinessStock";
import { BusinessItems } from "./BusinessItems";
import { BusinessInbox } from "./BusinessInbox";
import { BusinessApprovals, BusinessApprovalDetail } from "./BusinessApprovals";
import { pendingConfirmation } from "../services/pendingConfirmation";
import { NotificationSettings } from "./NotificationSettings";
import { ReportingDesktop } from "./ReportingDesktop";
import { ConnectedDevices } from "./ConnectedDevices";
import { PushSettings } from "./PushSettings";
import { type usePushSettings } from "./usePushSettings";
import { useReducedMotion } from "./useReducedMotion";
import { LanguageSettings } from "./LanguageSettings";
import { type ReportPeriod } from "../domain/reportPeriod";

type Tabs = {
  Today: undefined;
  Transactions: undefined;
  Insights:
    | {
        period?: ReportPeriod;
        orders?: boolean;
        activity?: { section: ActivityReport; branchId: string };
      }
    | undefined;
  Stock: undefined;
  Inbox: undefined;
  More: undefined;
};
type Routes = {
  Home: NavigatorScreenParams<Tabs> | undefined;
  Branches: {
    destination:
      | "scope"
      | "Notifications"
      | "ApprovalNotifications"
      | "StockNotifications"
      | "Publisher";
  };
  Notifications: { branchId: string };
  ApprovalNotifications: { branchId: string };
  StockNotifications: { branchId: string };
  Publisher: { branchId: string };
  Devices: undefined;
  Security: undefined;
  Language: undefined;
  PhoneNotifications: undefined;
  Account: undefined;
  Help: undefined;
  Offer: undefined;
  Messages: undefined;
  Approvals: undefined;
  Approval: { requestId: string };
};
type Model = {
  credential: Credential;
  context: BusinessContext;
  branch: string | null;
  setBranch: (id: string | null) => void;
  onAccessLost: () => void;
  onSignOut: () => void;
  security: React.ReactNode;
  canLock: boolean;
  onLock: () => void;
  push: ReturnType<typeof usePushSettings>;
  generation: number;
  publisherChanged: () => void;
};
const Context = createContext<Model | null>(null);
function useModel() {
  const value = useContext(Context);
  if (!value) throw new Error("Account missing");
  return value;
}
const Stack = createNativeStackNavigator<Routes>(),
  Tab = createBottomTabNavigator<Tabs>();
function palette(dark: boolean) {
  return {
    ink: dark ? "#eef5fa" : "#172b37",
    muted: dark ? "#afc1cb" : "#566a77",
    background: dark ? "#101e26" : "#f5f7f8",
    card: dark ? "#192d38" : "#ffffff",
    brand: ownerPilot
      ? dark
        ? "#8abcff"
        : "#1358bd"
      : dark
        ? "#71d9ba"
        : "#146b54",
    border: dark ? "#36505e" : "#d9e2e7",
  };
}
function Page({
  children,
  top = false,
  refresh,
}: {
  children: React.ReactNode;
  top?: boolean;
  refresh?: RefreshBinding;
}) {
  const insets = useSafeAreaInsets(),
    colors = palette(useColorScheme() === "dark");
  const scroll = useRef<ScrollView>(null),
    focused = useRef(false),
    binding = useRef(refresh);
  const keyboard = usePageKeyboard(scroll);
  binding.current = refresh;
  useScrollToTop(scroll);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) binding.current?.run();
      focused.current = true;
    }, []),
  );
  return (
    <ScrollView
      ref={scroll}
      automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
      scrollEventThrottle={16}
      onScroll={
        Platform.OS === "android" || Platform.OS === "ios"
          ? (e) => {
              keyboard.offset.current = e.nativeEvent.contentOffset.y;
            }
          : undefined
      }
      style={{
        flex: 1,
        marginTop: top ? insets.top : 0,
        backgroundColor: colors.background,
      }}
      contentContainerStyle={{
        paddingHorizontal: 22,
        paddingTop: 22,
        paddingBottom: 30 + keyboard.padding,
        gap: 16,
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      scrollsToTop
      refreshControl={
        <RefreshControl
          enabled={!!refresh}
          refreshing={refresh?.busy ?? false}
          onRefresh={refresh?.run}
          tintColor={colors.brand}
        />
      }
    >
      <FocusField.Provider value={keyboard.focus}>
        <ReviewScroll.Provider value={scroll}>{children}</ReviewScroll.Provider>
      </FocusField.Provider>
    </ScrollView>
  );
}
function Heading({ children }: { children: React.ReactNode }) {
  const colors = palette(useColorScheme() === "dark");
  return (
    <Text
      accessibilityRole="header"
      style={{
        color: colors.ink,
        fontSize: 27,
        lineHeight: 34,
        fontWeight: "700",
      }}
    >
      {children}
    </Text>
  );
}
function MenuRow({
  title,
  detail,
  icon,
  onPress,
}: {
  title: string;
  detail?: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
}) {
  const colors = palette(useColorScheme() === "dark");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 72,
        padding: 16,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.card,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={23} color={colors.brand} accessible={false} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: colors.ink, fontSize: 17, fontWeight: "600" }}>
          {title}
        </Text>
        {detail ? (
          <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Ionicons
        name={isRTL() ? "chevron-back" : "chevron-forward"}
        size={18}
        color={colors.muted}
        accessible={false}
      />
    </Pressable>
  );
}
function branchLabels(branches: BusinessContext["branches"]) {
  return locationLabels(branches, t("allBranches"), ownerPilot);
}
function Scope() {
  useLocale();
  const model = useModel(),
    navigation = useNavigation<NativeStackScreenProps<Routes>["navigation"]>(),
    colors = palette(useColorScheme() === "dark");
  const selected = model.context.branches.find(
    (branch) => branch.id === model.branch,
  );
  if (model.context.branches.length === 1)
    return (
      <Text style={{ color: colors.muted, fontSize: 15 }}>
        {t("branchLabel", { name: model.context.branches[0]!.name })}
      </Text>
    );
  if (!model.context.branches.length) return null;
  return (
    <Button
      secondary
      label={
        selected
          ? branchLabels(model.context.branches).get(selected.id)!
          : t("allBranches")
      }
      onPress={() => navigation.navigate("Branches", { destination: "scope" })}
    />
  );
}
// When the owner has both Sales and Stock, the inbox still
// accepts notifications and has entry points on Today and More.
function fullOwnerTabs(context: BusinessContext) {
  return (
    ownerPilot &&
    context.branches.length > 0 &&
    context.capabilities.includes("stock.read") &&
    context.capabilities.includes("overview.read")
  );
}
function Today() {
  const focused = useIsFocused();
  useLocale();
  const navigation =
    useNavigation<NativeStackScreenProps<Routes>["navigation"]>();
  const model = useModel(),
    [refresh, setRefresh] = useState<RefreshBinding>(null),
    colors = palette(useColorScheme() === "dark");
  const [primary, setPrimary] = useState<string | null>(null);
  const [revision, refreshTotals] = useState(0);
  const [activityRefresh, setActivityRefresh] = useState<RefreshBinding>(null);
  const current =
    model.branch ??
    (model.context.branches.length === 1
      ? model.context.branches[0]?.id
      : undefined);
  const combinedRefresh = activityRefresh
    ? {
        busy: activityRefresh.busy || !!refresh?.busy,
        run: () => {
          refreshTotals((n) => n + 1);
          activityRefresh.run();
          refresh?.run();
        },
      }
    : refresh;
  return (
    <Page
      top
      refresh={
        ownerPilot && !current && model.context.branches.length > 1
          ? { busy: false, run: () => refreshTotals((n) => n + 1) }
          : combinedRefresh
      }
    >
      <Text
        style={{
          color: colors.brand,
          letterSpacing: 1.5,
          fontSize: 12,
          fontWeight: "700",
        }}
      >
        {t("appName").toUpperCase()}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Heading>{model.context.businessName}</Heading>
        </View>
        {fullOwnerTabs(model.context) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("inbox")}
            style={{
              minWidth: 48,
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 24,
              backgroundColor: colors.card,
            }}
            onPress={() => navigation.navigate("Messages")}
          >
            <Ionicons
              name="notifications-outline"
              color={colors.brand}
              size={24}
            />
          </Pressable>
        )}
      </View>
      <Scope />
      {ownerPilot &&
        focused &&
        model.context.capabilities.includes("overview.read") &&
        model.context.branches.length > 0 && (
          <OwnerPanel
            onPrimary={setPrimary}
            reviewStock={
              model.context.capabilities.includes("stock.read")
                ? () => navigation.navigate("Home", { screen: "Stock" })
                : undefined
            }
            reviewApprovals={
              model.context.capabilities.includes("approvals.read")
                ? () => navigation.navigate("Approvals")
                : undefined
            }
            key={JSON.stringify([
              revision,
              model.context,
              model.branch,
              model.generation,
              model.credential.expiresAt,
            ])}
            credential={model.credential}
            context={model.context}
            branch={model.branch}
            onAccessLost={model.onAccessLost}
            select={model.setBranch}
          />
        )}
      {ownerPilot && model.context.capabilities.includes("overview.read") && (
        <>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button
              secondary
              label="Sales reports"
              onPress={() =>
                navigation.navigate("Home", {
                  screen: "Insights",
                  params: { period: "today", orders: false },
                })
              }
            />
            <Button
              secondary
              label={insightText("Yesterday")}
              onPress={() =>
                navigation.navigate("Home", {
                  screen: "Insights",
                  params: { period: "yesterday", orders: false },
                })
              }
            />
            <Button
              secondary
              label={insightText("Last week")}
              onPress={() =>
                navigation.navigate("Home", {
                  screen: "Insights",
                  params: { period: "lastWeek", orders: false },
                })
              }
            />
          </View>
        </>
      )}

      {ownerPilot &&
        focused &&
        current &&
        model.context.capabilities.includes("overview.read") && (
          <BusinessInsights
            key={JSON.stringify([
              current,
              model.generation,
              model.credential.expiresAt,
            ])}
            context={model.context}
            branch={current}
            credential={model.credential}
            activity={(section) =>
              navigation.navigate("Home", {
                screen: "Insights",
                params: {
                  period: "today",
                  activity: { section, branchId: current },
                },
              })
            }
            onAccessLost={model.onAccessLost}
            onRefreshBinding={setActivityRefresh}
          />
        )}
      {model.context.capabilities.includes("overview.read") &&
      model.context.branches.length ? (
        !ownerPilot && !current && model.context.branches.length > 1 ? (
          focused && (
            <ConsolidatedSales
              key={model.generation}
              context={model.context}
              credential={model.credential}
              period="today"
              select={model.setBranch}
              onAccessLost={model.onAccessLost}
              onRefreshBinding={setRefresh}
            />
          )
        ) : (
          (!ownerPilot ||
            !!model.branch ||
            model.context.branches.length === 1) && (
            <LiveOverview
              compact={ownerPilot && !!current && primary === current}
              key={JSON.stringify([model.generation, current])}
              credential={model.credential}
              context={model.context}
              branch={model.branch}
              onAccessLost={model.onAccessLost}
              onRefreshBinding={setRefresh}
            />
          )
        )
      ) : (
        <Card>
          <Heading>{t("noAccess")}</Heading>
          <Text style={{ color: colors.muted, lineHeight: 23 }}>
            {t("noAccessHelp")}
          </Text>
        </Card>
      )}
      {!ownerPilot && model.context.capabilities.includes("overview.read") && (
        <>
          <MenuRow
            title={insightText("Yesterday")}
            icon="calendar-outline"
            onPress={() =>
              navigation.navigate("Home", {
                screen: "Insights",
                params: { period: "yesterday" },
              })
            }
          />
          <MenuRow
            title={insightText("Last week")}
            icon="calendar-outline"
            onPress={() =>
              navigation.navigate("Home", {
                screen: "Insights",
                params: { period: "lastWeek" },
              })
            }
          />
        </>
      )}
      {model.context.capabilities.includes("approvals.read") && (
        <MenuRow
          title={t("approvals")}
          detail={t("approvalListHelp")}
          icon="checkmark-circle-outline"
          onPress={() => navigation.navigate("Approvals")}
        />
      )}
      {!ownerPilot && model.context.capabilities.includes("stock.read") && (
        <MenuRow
          title={t("stock")}
          icon="cube-outline"
          onPress={() => navigation.navigate("Home", { screen: "Stock" })}
        />
      )}
    </Page>
  );
}
function Transactions() {
  const model = useModel(),
    focused = useIsFocused(),
    insets = useSafeAreaInsets();
  const colors = palette(useColorScheme() === "dark");
  const selected =
    model.context.branches.find((b) => b.id === model.branch) ??
    (model.context.branches.length === 1
      ? model.context.branches[0]
      : undefined);
  const [orders, setOrders] = useState(false);
  const navigation =
    useNavigation<NativeStackScreenProps<Routes>["navigation"]>();
  const [combined, showCombined] = useState(false);
  useEffect(() => {
    if (selected || !focused) showCombined(false);
  }, [selected?.id, focused]);
  if (focused && !selected && combined && canReadReceipts(model.context))
    return (
      <View
        style={{
          flex: 1,
          paddingTop: insets.top,
          backgroundColor: colors.background,
        }}
      >
        <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Sales"
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
              onPress={() => showCombined(false)}
            >
              <Ionicons name="arrow-back" color={colors.ink} size={24} />
            </Pressable>
            <Heading>All sales</Heading>
          </View>
          <Scope />
        </View>
        <CombinedSales
          key={JSON.stringify([
            model.generation,
            model.context.branches.map((b) => b.id),
          ])}
          context={model.context}
          credential={model.credential}
          onAccessLost={model.onAccessLost}
        />
      </View>
    );
  if (!focused) return null;
  if (!selected)
    return (
      <Page top>
        <Heading>Sales</Heading>
        <Scope />
        <MenuRow
          title="All sales"
          detail="Browse receipts and returns across all branches"
          icon="receipt-outline"
          onPress={() => showCombined(true)}
        />
        <MenuRow
          title="Online orders"
          detail="Check payment and fulfilment across branches"
          icon="bag-handle-outline"
          onPress={() =>
            navigation.navigate("Home", {
              screen: "Insights",
              params: { period: "today", orders: true },
            })
          }
        />
        <MenuRow
          title="Compare branches"
          detail="Sales, growth, items and average bill"
          icon="stats-chart-outline"
          onPress={() =>
            navigation.navigate("Home", {
              screen: "Insights",
              params: { period: "today", orders: false },
            })
          }
        />
      </Page>
    );
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        backgroundColor: colors.background,
      }}
    >
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 10 }}>
        <Heading>Sales</Heading>
        {model.context.branches.length > 1 && <Scope />}
        <View
          style={{
            flexDirection: "row",
            borderRadius: 14,
            padding: 4,
            backgroundColor: colors.border,
          }}
        >
          {["All sales", "Online orders"].map((name, index) => {
            const active = orders === (index === 1);
            return (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setOrders(index === 1)}
                style={{
                  flex: 1,
                  minHeight: 44,
                  padding: 6,
                  justifyContent: "center",
                  borderRadius: 11,
                  backgroundColor: active ? colors.card : "transparent",
                }}
              >
                <Text
                  style={{
                    textAlign: "center",
                    fontWeight: "700",
                    color: active ? colors.brand : colors.muted,
                  }}
                >
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <SalesHistory
        embedded
        key={JSON.stringify([model.generation, selected.id, orders])}
        context={model.context}
        credential={model.credential}
        branch={selected}
        orders={orders}
        range={reportRange("today", selected.timezone)}
        onAccessLost={model.onAccessLost}
        close={() => navigation.goBack()}
      />
    </View>
  );
}
function Insights() {
  useLocale();
  const route = useRoute<RouteProp<Tabs, "Insights">>();
  const navigation =
    useNavigation<
      import("@react-navigation/native").NavigationProp<Tabs, "Insights">
    >();
  const period = route.params?.period;
  const comparisonPeriod =
    period === "yesterday" ||
    period === "lastSeven" ||
    period === "lastWeek" ||
    period === "lastMonth"
      ? period
      : "today";
  const focused = useIsFocused();
  const model = useModel(),
    [refresh, setRefresh] = useState<RefreshBinding>(null);
  // Keep only report keys in memory, never report data or customer details.
  const [favorites, setFavorites] = useState<Map<string, string[]>>(
    () => new Map(),
  );
  const scope = ownerPilot
    ? branchHint(
        model.credential,
        model.context,
        model.branch ??
          (model.context.branches.length === 1
            ? (model.context.branches[0]?.id ?? null)
            : null),
      )
    : null;
  const toggleFavorite = (key: string) => {
    if (!scope) return;
    setFavorites((previous) => {
      const next = new Map(previous);
      const current = previous.get(scope) ?? [];
      next.set(
        scope,
        current.includes(key)
          ? current.filter((item) => item !== key)
          : [key, ...current],
      );
      return next;
    });
  };
  return (
    <Page top refresh={refresh}>
      <Heading>{ownerPilot ? "Reports" : t("insights")}</Heading>
      <Scope />
      {focused && (
        <>
          {!ownerPilot &&
          !model.branch &&
          model.context.branches.length > 1 &&
          model.context.capabilities.includes("overview.read") ? (
            <ConsolidatedSales
              key={JSON.stringify([model.generation, comparisonPeriod])}
              context={model.context}
              credential={model.credential}
              period={comparisonPeriod}
              changePeriod={(period) => navigation.setParams({ period })}
              select={model.setBranch}
              onAccessLost={model.onAccessLost}
              onRefreshBinding={setRefresh}
            />
          ) : ownerPilot &&
            !model.branch &&
            model.context.branches.length > 1 &&
            model.context.capabilities.includes("overview.read") ? (
            <BranchReports
              initialOrders={route.params?.orders}
              key={JSON.stringify([model.generation, route.params?.orders])}
              context={model.context}
              credential={model.credential}
              onAccessLost={model.onAccessLost}
              period={comparisonPeriod}
              setPeriod={(period) => navigation.setParams({ period })}
              select={model.setBranch}
            />
          ) : (
            <BusinessInsights
              key={JSON.stringify([
                model.generation,
                model.branch,
                route.params?.period,
                route.params?.activity,
              ])}
              initialSection={
                route.params?.activity?.branchId ===
                (model.branch ??
                  (model.context.branches.length === 1
                    ? model.context.branches[0]?.id
                    : null))
                  ? route.params?.activity?.section
                  : undefined
              }
              favorites={scope ? favorites.get(scope) : undefined}
              toggleFavorite={scope ? toggleFavorite : undefined}
              directory={ownerPilot && !route.params?.period}
              initialPeriod={route.params?.period}
              credential={model.credential}
              context={model.context}
              branch={model.branch}
              onAccessLost={model.onAccessLost}
              onRefreshBinding={setRefresh}
            />
          )}
        </>
      )}
    </Page>
  );
}
function Stock() {
  useLocale();
  const model = useModel(),
    focused = useIsFocused(),
    navigation = useNavigation<NativeStackScreenProps<Routes>["navigation"]>();
  const [refresh, setRefresh] = useState<RefreshBinding>(null);
  const [lookup, handoff] = useState<{ id: string; term: string }>();
  // Only the panel mounted by this explicit drill-down may consume the term.
  useEffect(() => {
    if (lookup) handoff(undefined);
  }, [lookup]);
  return (
    <Page top refresh={refresh}>
      {ownerPilot && <Heading>Inventory</Heading>}
      <Scope />
      {ownerPilot &&
        focused &&
        model.context.capabilities.includes("overview.read") &&
        (model.branch || model.context.branches.length === 1) && (
          <OwnerPanel
            initialStockTerm={
              lookup?.id === model.branch ? lookup?.term : undefined
            }
            inventoryOnly
            key={JSON.stringify([
              model.context,
              model.branch,
              model.generation,
              model.credential.expiresAt,
            ])}
            credential={model.credential}
            context={model.context}
            branch={model.branch}
            onAccessLost={model.onAccessLost}
            select={model.setBranch}
          />
        )}
      {focused && (
        <>
          {ownerPilot &&
          !model.branch &&
          model.context.branches.length > 1 &&
          model.context.capabilities.includes("overview.read") &&
          model.context.capabilities.includes("stock.read") ? (
            <BranchReports
              key={model.generation}
              context={model.context}
              credential={model.credential}
              onAccessLost={model.onAccessLost}
              select={(id, _, term) => {
                if (term) handoff({ id, term });
                model.setBranch(id);
              }}
              stock
            />
          ) : (
            <BusinessStock
              key={JSON.stringify([model.generation, model.branch])}
              credential={model.credential}
              context={model.context}
              branch={model.branch}
              onAccessLost={model.onAccessLost}
              onRefreshBinding={setRefresh}
            />
          )}
        </>
      )}
      {model.context.capabilities.includes("notifications.self.manage") &&
        model.context.branches.length > 0 && (
          <Button
            label={t("stockAlerts")}
            secondary
            onPress={() => {
              const branchId =
                model.branch ??
                (model.context.branches.length === 1
                  ? model.context.branches[0]!.id
                  : null);
              if (branchId)
                navigation.navigate("StockNotifications", { branchId });
              else
                navigation.navigate("Branches", {
                  destination: "StockNotifications",
                });
            }}
          />
        )}
    </Page>
  );
}
function Inbox() {
  useLocale();
  const focused = useIsFocused();
  const model = useModel(),
    navigation = useNavigation<NativeStackScreenProps<Routes>["navigation"]>(),
    [refresh, setRefresh] = useState<RefreshBinding>(null);
  return (
    <Page top refresh={refresh}>
      {model.context.capabilities.includes("approvals.read") && (
        <MenuRow
          title={t("approvals")}
          detail={t("approvalListHelp")}
          icon="checkmark-circle-outline"
          onPress={() => navigation.navigate("Approvals")}
        />
      )}
      {focused && (
        <BusinessInbox
          credential={model.credential}
          context={model.context}
          onAccessLost={model.onAccessLost}
          onRefreshBinding={setRefresh}
          onOpenApproval={(requestId) =>
            navigation.navigate("Approval", { requestId })
          }
        />
      )}
    </Page>
  );
}
function Offer() {
  const darkOffers = useColorScheme() === "dark";
  const [targets, update] = useState<string[]>([]);
  const model = useModel(),
    focused = useIsFocused();
  const branch =
    model.context.branches.find((b) => b.id === model.branch) ??
    (model.context.branches.length === 1
      ? model.context.branches[0]
      : undefined);
  const selected = model.context.branches.filter((b) => targets.includes(b.id));
  return (
    <Page>
      <Scope />
      {focused &&
        !branch &&
        model.context.capabilities.includes("reporting.manage") && (
          <>
            <Heading>Preview at selected branches</Heading>
            <Text style={{ color: palette(darkOffers).muted }}>
              Select one branch above to manage its offers.
            </Text>
            {model.context.branches.map((b) => (
              <Button
                key={b.id}
                secondary={!targets.includes(b.id)}
                label={
                  (targets.includes(b.id) ? "Remove " : "Include ") +
                  b.name +
                  " - " +
                  shortRef(
                    b.id,
                    model.context.branches.map((c) => c.id),
                  )
                }
                onPress={() =>
                  update(
                    targets.includes(b.id)
                      ? targets.filter((id) => id !== b.id)
                      : [...targets, b.id],
                  )
                }
              />
            ))}
            {selected.map((b) => (
              <OfferPreview
                key={JSON.stringify([model.generation, b.id])}
                branch={b}
              />
            ))}
          </>
        )}
      {focused && branch ? (
        <BranchOffers
          context={model.context}
          credential={model.credential}
          onAccessLost={model.onAccessLost}
          key={JSON.stringify([model.generation, branch.id])}
          branch={branch}
        />
      ) : null}
    </Page>
  );
}
function More() {
  useLocale();
  const model = useModel(),
    navigation = useNavigation<NativeStackScreenProps<Routes>["navigation"]>();
  function openModule(
    name:
      | "Notifications"
      | "ApprovalNotifications"
      | "StockNotifications"
      | "Publisher",
  ) {
    const branchId =
      model.branch ??
      (model.context.branches.length === 1
        ? model.context.branches[0]!.id
        : null);
    if (branchId) navigation.navigate(name, { branchId });
    else navigation.navigate("Branches", { destination: name });
  }
  return (
    <Page top>
      <Heading>{t("more")}</Heading>
      <Scope />
      {ownerPilot &&
        model.context.capabilities.includes("reporting.manage") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title="Offers"
            detail="Check gross profit or manage reusable branch codes"
            icon="pricetag-outline"
            onPress={() => navigation.navigate("Offer")}
          />
        )}
      {ownerPilot && canReadInbox(model.context) && (
        <MenuRow
          title={t("inbox")}
          icon="mail-outline"
          onPress={() =>
            fullOwnerTabs(model.context)
              ? navigation.navigate("Messages")
              : navigation.navigate("Home", { screen: "Inbox" })
          }
        />
      )}

      <MenuRow
        title={insightText("Account & server")}
        icon="person-circle-outline"
        onPress={() => navigation.navigate("Account")}
      />
      {model.context.capabilities.includes("approvals.read") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title={t("approvals")}
            icon="checkmark-circle-outline"
            onPress={() => navigation.navigate("Approvals")}
          />
        )}
      {model.context.capabilities.includes("overview.read") &&
        model.context.capabilities.includes("notifications.self.manage") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title={t("notificationSettings")}
            detail={t("notificationMenuHelp")}
            icon="notifications-outline"
            onPress={() => openModule("Notifications")}
          />
        )}
      {model.context.capabilities.includes("approvals.read") &&
        model.context.capabilities.includes("notifications.self.manage") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title={t("approvalAlerts")}
            icon="notifications-outline"
            onPress={() => openModule("ApprovalNotifications")}
          />
        )}
      {model.context.capabilities.includes("stock.read") &&
        model.context.capabilities.includes("notifications.self.manage") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title={t("stockAlerts")}
            icon="notifications-outline"
            onPress={() => openModule("StockNotifications")}
          />
        )}
      {supportsPush && (
        <MenuRow
          title={t("phoneNotifications")}
          icon="phone-portrait-outline"
          onPress={() => navigation.navigate("PhoneNotifications")}
        />
      )}
      {model.context.capabilities.includes("reporting.manage") &&
        model.context.branches.length > 0 && (
          <MenuRow
            title={t("reportingDesktop")}
            detail={t("publisherMenuHelp")}
            icon="desktop-outline"
            onPress={() => openModule("Publisher")}
          />
        )}
      <MenuRow
        title={t("connectedDevices")}
        detail={t("deviceMenuHelp")}
        icon="phone-portrait-outline"
        onPress={() => navigation.navigate("Devices")}
      />
      {supportsRememberedSession && (
        <>
          <MenuRow
            title={t("securitySettings")}
            detail={t("securityMenuHelp")}
            icon="shield-checkmark-outline"
            onPress={() => navigation.navigate("Security")}
          />
          {model.canLock && (
            <Button label={t("lockApp")} secondary onPress={model.onLock} />
          )}
        </>
      )}
      <MenuRow
        title={t("language")}
        icon="language-outline"
        onPress={() => navigation.navigate("Language")}
      />
      <Button label={t("signOut")} secondary onPress={model.onSignOut} />
      <MenuRow
        title={insightText("Help & about")}
        icon="help-circle-outline"
        onPress={() => navigation.navigate("Help")}
      />
    </Page>
  );
}
function ApprovalsPage({
  navigation,
}: NativeStackScreenProps<Routes, "Approvals">) {
  const model = useModel(),
    [refresh, setRefresh] = useState<RefreshBinding>(null);
  return (
    <Page refresh={refresh}>
      <Scope />
      <BusinessApprovals
        credential={model.credential}
        context={model.context}
        branchId={model.branch ?? undefined}
        onAccessLost={model.onAccessLost}
        onRefreshBinding={setRefresh}
        onOpen={(requestId) => navigation.navigate("Approval", { requestId })}
      />
    </Page>
  );
}
function ApprovalPage({ route }: NativeStackScreenProps<Routes, "Approval">) {
  const model = useModel(),
    [refresh, setRefresh] = useState<RefreshBinding>(null);
  return (
    <Page refresh={refresh}>
      <BusinessApprovalDetail
        credential={model.credential}
        context={model.context}
        requestId={route.params.requestId}
        onAccessLost={model.onAccessLost}
        onRefreshBinding={setRefresh}
      />
    </Page>
  );
}
function Home() {
  const locale = useLocale();
  const model = useModel(),
    colors = palette(useColorScheme() === "dark");
  const insets = useSafeAreaInsets();
  const { fontScale, width } = useWindowDimensions();
  function tabLabel(route: keyof Tabs) {
    if (route === "Transactions") return "Sales";
    if (ownerPilot && locale === "en") {
      if (route === "Today") return "Home";
      if (route === "Insights") return "Reports";
      if (route === "Stock") return "Inventory";
    }
    return t(
      (
        {
          Today: "today",
          Insights: "insights",
          Stock: "stock",
          Inbox: "inbox",
          More: "more",
        } as const
      )[route],
    );
  }
  const [labelHeight, setLabelHeight] = useState(18 * fontScale);
  useEffect(() => setLabelHeight(18 * fontScale), [locale, fontScale, width]);
  // Keep each destination reachable when enlarged labels would consume
  // the content area. The tab retains its full accessibility name.
  const compactTabs = ownerPilot && labelHeight > 48;
  return (
    <Tab.Navigator
      backBehavior="initialRoute"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          height:
            (compactTabs ? 56 : Math.max(70, 42 + labelHeight)) + insets.bottom,
          paddingTop: 4,
          paddingBottom: Math.max(4, insets.bottom),
        },
        tabBarAccessibilityLabel: tabLabel(route.name),
        tabBarShowLabel: !compactTabs,
        tabBarLabelPosition: "below-icon",
        tabBarLabel: ({ color }) => (
          <Text
            onLayout={(event) => {
              const height = Math.ceil(event.nativeEvent.layout.height);
              if (Number.isFinite(height))
                setLabelHeight((previous) => Math.max(previous, height));
            }}
            style={{
              color,
              fontSize: 12,
              lineHeight: 18,
              fontWeight: "600",
              textAlign: "center",
              alignSelf: "stretch",
              maxWidth: "100%",
            }}
          >
            {tabLabel(route.name)}
          </Text>
        ),
        tabBarIcon: ({ color, size }) => (
          <Ionicons
            accessible={false}
            name={
              route.name === "Today"
                ? "home-outline"
                : route.name === "Transactions"
                  ? "receipt-outline"
                  : route.name === "Insights"
                    ? "stats-chart-outline"
                    : route.name === "Stock"
                      ? "cube-outline"
                      : route.name === "Inbox"
                        ? "mail-outline"
                        : "ellipsis-horizontal-circle-outline"
            }
            color={color}
            size={size}
          />
        ),
        tabBarHideOnKeyboard: true,
      })}
    >
      <Tab.Screen
        name="Today"
        component={Today}
        options={{ title: t("today") }}
      />
      {!ownerPilot &&
        model.context.capabilities.includes("overview.read") &&
        model.context.branches.length > 0 && (
          <Tab.Screen
            name="Insights"
            component={Insights}
            options={{ title: t("insights") }}
          />
        )}
      {ownerPilot &&
        canReadReceipts(model.context) &&
        model.context.branches.length > 0 && (
          <Tab.Screen
            name="Transactions"
            component={Transactions}
            options={{ title: "Sales" }}
          />
        )}
      {canReadInbox(model.context) && !fullOwnerTabs(model.context) && (
        <Tab.Screen
          name="Inbox"
          component={Inbox}
          options={{ title: t("inbox") }}
        />
      )}
      {model.context.capabilities.includes("stock.read") &&
        model.context.branches.length > 0 && (
          <Tab.Screen
            name="Stock"
            component={Stock}
            options={{ title: t("stock") }}
          />
        )}
      {ownerPilot &&
        model.context.capabilities.includes("overview.read") &&
        model.context.branches.length > 0 && (
          <Tab.Screen
            name="Insights"
            listeners={({ navigation }) => ({
              tabPress: (event) => {
                event.preventDefault();
                navigation.navigate("Insights", {
                  period: undefined,
                  orders: undefined,
                  activity: undefined,
                });
              },
            })}
            component={Insights}
            options={{ title: t("insights") }}
          />
        )}
      <Tab.Screen name="More" component={More} options={{ title: t("more") }} />
    </Tab.Navigator>
  );
}
function Branches({
  navigation,
  route,
}: NativeStackScreenProps<Routes, "Branches">) {
  useLocale();
  const model = useModel();
  const [filter, search] = useState("");
  const [index, highlight] = useState(-1);
  const labels = branchLabels(model.context.branches);
  const matches = model.context.branches.filter((b) =>
    labels.get(b.id)!.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const dark = useColorScheme() === "dark";
  function choose(branchId: string | null) {
    model.setBranch(branchId);
    if (route.params.destination === "scope") navigation.goBack();
    else if (branchId)
      navigation.replace(route.params.destination, { branchId });
  }
  return (
    <Page>
      {route.params.destination === "scope" && (
        <Button
          label={t("allBranches")}
          secondary={model.branch !== null}
          onPress={() => choose(null)}
        />
      )}
      {(ownerPilot || model.context.branches.length > 10) && (
        <TextInput
          // Android Tab can move focus to a result before Enter selects it.
          // Dismiss the keyboard on the outgoing field while it is mounted.
          onBlur={
            Platform.OS === "android"
              ? ({ nativeEvent: { target } }) => {
                  if (typeof target === "number")
                    UIManager.dispatchViewManagerCommand(target, "blur", []);
                }
              : undefined
          }
          accessibilityLabel="Find branch"
          placeholder="Find branch"
          placeholderTextColor={dark ? "#afbdc9" : "#546775"}
          style={{
            color: dark ? "white" : "black",
            padding: 12,
            borderWidth: 1,
            borderColor: "#899ba8",
          }}
          value={filter}
          onChangeText={(v) => {
            search(v);
            highlight(-1);
          }}
          onKeyPress={(e) => {
            const key = String(e.nativeEvent.key);
            if (key === "Escape") navigation.goBack();
            if (key === "ArrowDown" || key === "ArrowUp") {
              e.preventDefault();
              highlight((i) =>
                key === "ArrowDown"
                  ? Math.min(i + 1, matches.length - 1)
                  : Math.max(i - 1, 0),
              );
            }
          }}
          onSubmitEditing={() => {
            const b = matches[Math.max(0, index)];
            if (b) choose(b.id);
          }}
        />
      )}
      {index >= 0 && matches[index] && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: dark ? "white" : "black" }}
        >
          {labels.get(matches[index]!.id)}
        </Text>
      )}
      {ownerPilot && !matches.length && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: dark ? "white" : "black" }}
        >
          No matching branches. Clear the search to see all branches.
        </Text>
      )}
      {matches.map((branch) => (
        <Button
          key={branch.id}
          label={labels.get(branch.id)!}
          secondary={(matches[index]?.id ?? model.branch) !== branch.id}
          onPress={() => choose(branch.id)}
        />
      ))}
      <Button
        label={t("cancel")}
        secondary
        onPress={() => navigation.goBack()}
      />
    </Page>
  );
}
function NotificationPage({
  route,
  navigation,
}: NativeStackScreenProps<
  Routes,
  "Notifications" | "ApprovalNotifications" | "StockNotifications"
>) {
  useLocale();
  const reducedMotion = useReducedMotion();
  const model = useModel(),
    [dirty, setDirty] = useState(false),
    [action, setAction] = useState<NavigationAction | null>(null),
    colors = palette(useColorScheme() === "dark");
  usePreventRemove(dirty, ({ data }) => setAction(data.action));
  return (
    <>
      <Page>
        <Heading>
          {
            model.context.branches.find(
              (branch) => branch.id === route.params.branchId,
            )?.name
          }
        </Heading>
        <NotificationSettings
          key={route.name + route.params.branchId + model.generation}
          approvalContext={
            route.name === "ApprovalNotifications" ? model.context : undefined
          }
          stockContext={
            route.name === "StockNotifications" ? model.context : undefined
          }
          summaryContext={model.context}
          page
          credential={model.credential}
          branchId={route.params.branchId}
          onAccessLost={model.onAccessLost}
          onClose={() => navigation.goBack()}
          onDirtyChanged={setDirty}
        />
      </Page>
      <Modal
        visible={!!action}
        transparent
        animationType={reducedMotion ? "none" : "fade"}
        onRequestClose={() => setAction(null)}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            padding: 24,
            backgroundColor: "rgba(0,0,0,0.45)",
          }}
          accessibilityViewIsModal
        >
          <Card>
            <Heading>{t("discardChanges")}</Heading>
            <Text style={{ color: colors.ink, lineHeight: 23 }}>
              {t("discardChangesHelp")}
            </Text>
            <Button label={t("keepEditing")} onPress={() => setAction(null)} />
            <Button
              label={t("discard")}
              secondary
              onPress={() => {
                if (action) navigation.dispatch(action);
                setAction(null);
              }}
            />
          </Card>
        </View>
      </Modal>
    </>
  );
}
export function BusinessNavigation({
  scopeHint,
  onLock,
  credential,
  context,
  onAccessLost,
  onSignOut,
  security,
  canLock,
  push,
  inboxIntent,
  onInboxConsumed,
}: Omit<Model, "branch" | "setBranch" | "generation" | "publisherChanged"> & {
  scopeHint: React.MutableRefObject<string | null>;
  inboxIntent: number;
  onInboxConsumed: () => void;
}) {
  useLocale();
  const [branch, changeBranch] = useState<string | null>(() =>
      ownerPilot
        ? restoredBranch(credential, context, scopeHint.current)
        : null,
    ),
    [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (ownerPilot) scopeHint.current = branchHint(credential, context, branch);
  }, [branch, context, credential, scopeHint]);
  useShopWording(credential, context, branch, onAccessLost);
  const reducedMotion = useReducedMotion();
  const navigation = useNavigationContainerRef<Routes>(),
    dark = useColorScheme() === "dark",
    colors = palette(dark);
  function openPendingInbox() {
    if (inboxIntent && navigation.isReady() && canReadInbox(context)) {
      if (fullOwnerTabs(context)) navigation.navigate("Messages");
      else if (context.branches.length > 0)
        navigation.navigate("Home", { screen: "Inbox" });
      onInboxConsumed();
    }
  }
  useEffect(openPendingInbox, [inboxIntent]);
  const model: Model = {
    credential,
    context,
    branch,
    setBranch: changeBranch,
    onLock,
    onAccessLost,
    onSignOut,
    security,
    canLock,
    push,
    generation,
    publisherChanged: () => setGeneration((value) => value + 1),
  };
  return (
    <Context.Provider value={model}>
      <NavigationContainer
        direction={isRTL() ? "rtl" : "ltr"}
        ref={navigation}
        onReady={() => {
          const pending = pendingConfirmation(credential.origin, context);
          if (pending && context.capabilities.includes("approvals.read"))
            navigation.navigate("Approval", { requestId: pending.requestId });
          else openPendingInbox();
        }}
        theme={{
          ...(dark ? DarkTheme : DefaultTheme),
          colors: {
            ...(dark ? DarkTheme : DefaultTheme).colors,
            primary: colors.brand,
            background: colors.background,
            card: colors.card,
            text: colors.ink,
            border: colors.border,
          },
        }}
      >
        <Stack.Navigator
          screenOptions={{
            headerBackTitle: t("back"),
            animation: reducedMotion ? "none" : "default",
            headerTintColor: colors.brand,
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen
            name="Home"
            component={Home}
            options={{ headerShown: false }}
          />
          {ownerPilot && context.capabilities.includes("reporting.manage") && (
            <Stack.Screen
              name="Offer"
              component={Offer}
              options={{ title: "Offers" }}
            />
          )}
          {fullOwnerTabs(context) && (
            <Stack.Screen
              name="Messages"
              component={Inbox}
              options={{ title: t("inbox") }}
            />
          )}
          <Stack.Screen
            name="Branches"
            component={Branches}
            options={{ title: t("chooseBranch"), presentation: "modal" }}
          />
          {context.capabilities.includes("approvals.read") && (
            <>
              <Stack.Screen
                name="Approvals"
                component={ApprovalsPage}
                options={{ title: t("approvals") }}
              />
              <Stack.Screen
                name="Approval"
                component={ApprovalPage}
                options={{ title: t("reviewDecision") }}
              />
            </>
          )}
          <Stack.Screen
            name="Notifications"
            component={NotificationPage}
            options={{ title: t("notificationSettings") }}
          />
          {context.capabilities.includes("approvals.read") &&
            context.capabilities.includes("notifications.self.manage") && (
              <Stack.Screen
                name="ApprovalNotifications"
                component={NotificationPage}
                options={{ title: t("approvalAlerts") }}
              />
            )}
          {context.capabilities.includes("stock.read") &&
            context.capabilities.includes("notifications.self.manage") && (
              <Stack.Screen
                name="StockNotifications"
                component={NotificationPage}
                options={{ title: t("stockAlerts") }}
              />
            )}
          <Stack.Screen
            name="Publisher"
            options={{ title: t("reportingDesktop") }}
          >
            {({ route, navigation: nav }) => (
              <Page>
                <Heading>
                  {branchLabels(context.branches).get(route.params.branchId)}
                </Heading>
                <ReportingDesktop
                  key={route.params.branchId}
                  page
                  credential={credential}
                  branchId={route.params.branchId}
                  onAccessLost={onAccessLost}
                  onChanged={model.publisherChanged}
                  onClose={() => nav.goBack()}
                />
              </Page>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Devices"
            options={{ title: t("connectedDevices") }}
          >
            {({ navigation: nav }) => (
              <Page>
                <ConnectedDevices
                  page
                  credential={credential}
                  onAccessLost={onAccessLost}
                  onClose={() => nav.goBack()}
                />
              </Page>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Security"
            options={{ title: t("securitySettings") }}
          >
            {() => <Page>{security}</Page>}
          </Stack.Screen>
          <Stack.Screen name="Language" options={{ title: t("language") }}>
            {() => (
              <Page>
                <LanguageSettings page />
              </Page>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Account"
            options={{ title: insightText("Account & server") }}
          >
            {() => (
              <Page>
                <Card>
                  <Heading>{context.businessName}</Heading>
                  <Text style={{ color: colors.ink }}>{credential.origin}</Text>
                  <Text style={{ color: colors.ink }}>
                    {t("sessionExpires", {
                      date: new Intl.DateTimeFormat(undefined, {
                        dateStyle: "medium",
                      }).format(new Date(credential.expiresAt)),
                    })}
                  </Text>
                </Card>
                <Scope />
                <MenuRow
                  title={t("connectedDevices")}
                  icon="phone-portrait-outline"
                  onPress={() => navigation.navigate("Devices")}
                />
                <Button secondary label={t("signOut")} onPress={onSignOut} />
              </Page>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Help"
            options={{ title: insightText("Help & about") }}
          >
            {() => (
              <Page>
                <Card>
                  <Heading>{t("appName")}</Heading>
                  <Text style={{ color: colors.ink }}>
                    {t("summaryCompleteness")}
                  </Text>
                  <Text style={{ color: colors.ink }}>
                    {t("salesDefinition")}
                  </Text>
                  <Text style={{ color: colors.ink }}>{t("noAccessHelp")}</Text>
                </Card>
              </Page>
            )}
          </Stack.Screen>
          <Stack.Screen
            name="PhoneNotifications"
            options={{ title: t("phoneNotifications") }}
          >
            {() => (
              <Page>
                <PushSettings state={push} />
              </Page>
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </Context.Provider>
  );
}

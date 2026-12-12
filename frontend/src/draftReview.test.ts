import { expect, it } from "vitest";
import { reconcileFacts } from "./draftReview";

it("追加识别保留人工修改、主动清空和丢失字段，更新未改字段并展示冲突", () => {
  const previous = {地点:"路口", 时间:"", 车辆:2, 备注:"待查"};
  const result = reconcileFacts(previous, {...previous, 地点:"道路", 时间:"早晨"},
    {地点:"桥头", 时间:"夜间", 车辆:3, 新增:"行人"});
  expect(result.facts).toEqual({...previous, 车辆:3, 新增:"行人"});
  expect(result.changes).toContainEqual({field:"地点", before:"路口", after:"桥头", retained:true});
  expect(reconcileFacts(previous, undefined, {车辆:4}).facts).toEqual(previous);
});
